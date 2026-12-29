import { useQuery } from "@tanstack/react-query";
import { injector } from "@kepler.gl/components/dist/injector";
import TimeRangeSliderFactory from "@kepler.gl/components/dist/common/time-range-slider";
import { messages as keplerMessages } from "@kepler.gl/localization";
import { theme as keplerDark, themeLT as keplerLight } from "@kepler.gl/styles";
import { IntlProvider } from "react-intl";
import { ArrowPathIcon, PauseIcon, PlayIcon } from "@heroicons/react/24/solid";
import { useEffect, useMemo, useRef, useState } from "react";
import { ThemeProvider } from "styled-components";
import { resolveBound } from "@/shared/search";
import { api } from "@/client/lib/api";
import { readMapPalette } from "@/client/lib/map-theme";
import { m } from "@/client/paraglide/messages.js";
import { useThemeMode } from "@/client/lib/theme";
import { Button } from "@/client/components/ui/button";

/**
 * Import the slider directly to avoid loading incompatible map layers.
 * Pin Kepler because its internal dist paths are not a public API.
 *
 * Its components are factories that declare their dependencies on a `deps`
 * array, and an injector walks the tree and calls each one with its
 * dependencies already built. Two things get in the way here.
 *
 * `injector()` with no argument starts with an empty map, so the very first
 * lookup misses and it dies reading `.name` off a parent that does not exist
 * at the top of the tree. That reads exactly like a broken dependency and is
 * not one -- `appInjector` is the pre-populated one, and it lives on the
 * barrel we cannot import. So the map is built here, every factory provided
 * as itself.
 *
 * And one dependency arrives as a module namespace object rather than a
 * factory -- `{default, getTimeBinsForInterval, __esModule}` -- because the
 * bundler's CommonJS interop handed back the whole module where the `deps`
 * array expected its default export. Kepler's `provide` cannot take it: it
 * type-checks the key as well as the value and silently drops the pair. The
 * map goes in through `injector(map)` instead, keyed by the reference the
 * `deps` array actually holds and valued by the function behind it.
 */
type Factory = ((...deps: unknown[]) => unknown) & { deps?: unknown[] };

function collect(entry: unknown, into: Map<unknown, Factory>): void {
  const factory =
    typeof entry === "function"
      ? (entry as Factory)
      : (entry as { default?: Factory } | null)?.default;
  if (!factory || into.has(entry)) return;
  into.set(entry, factory);
  // The unwrapped factory's deps, not the namespace's -- a namespace has none,
  // which is how half the tree went missing on the first attempt.
  for (const dep of factory.deps ?? []) collect(dep, into);
}

const factories = new Map<unknown, Factory>();
collect(TimeRangeSliderFactory, factories);
/*
 * Only the plot.
 *
 * Kepler is here for the thing that is hard and solved -- a histogram with a
 * two-handle brush over it, on a time domain -- not for its chrome. Play,
 * reset and speed are three buttons; they are ours, built from the same
 * component as every other button in the atlas, so they look like the
 * application they are in rather than like a second one.
 */
const TimeRangeSlider = injector(factories as never).get(TimeRangeSliderFactory);

const EPOCH_START = Date.UTC(1803, 0, 1);
const EPOCH_END = Date.UTC(1900, 11, 31);
const DAY = 86_400_000;

/** Kepler names its histogram intervals; ours is a bar per year. */
const INTERVAL = "1-year";

/** How much faster than the base rate playback runs. */
const SPEEDS = [1, 2, 4] as const;

/** Coarse enough that bars are readable, fine enough to show shape. */
function bucketFor(days: number): "decade" | "year" | "month" | "week" | "day" {
  if (days > 25_000) return "year";
  if (days > 3_000) return "month";
  if (days > 700) return "week";
  return "day";
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** A palette colour at partial strength. Tokens resolve to opaque `rgb()`. */
const tint = (rgb: string, alpha: number) =>
  `rgba(${rgb.match(/[\d.]+/g)!.slice(0, 3).join(", ")}, ${alpha})`;

export function KeplerScrubber({
  from,
  to,
  onChange,
  selection,
}: {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  selection: {
    magistrate: string[];
    convict: string[];
  };
}) {
  const mode = useThemeMode();

  /**
   * Kepler's theme, wearing the atlas's colours.
   *
   * Kepler's own is a fixed dark grey, which is a different application's
   * surface sitting on ours -- and it does not follow the light and dark the
   * rest of the atlas switches between. Its theme is a plain object, so the
   * dozen values that decide how this widget looks are read from our own
   * stylesheet instead. Everything else stays Kepler's: only the colours move.
   */
  const { keplerTheme, bars } = useMemo(() => {
    const palette = readMapPalette();
    return {
      bars: palette["--color-accent"],
      keplerTheme: {
        ...keplerDark,
        bottomWidgetBgd: palette["--color-surface"],
        panelBackground: palette["--color-surface"],
        panelBackgroundHover: palette["--color-border"],
        textColor: palette["--color-ink"],
        titleTextColor: palette["--color-ink"],
        subtextColor: palette["--color-ink-muted"],
        subtextColorActive: palette["--color-accent"],
        histogramFillInRange: palette["--color-accent"],
        histogramFillOutRange: palette["--color-border"],
        histogramBreakLineColor: palette["--color-border"],
        // The brushed span, as a wash rather than a slab: Kepler's default is
        // opaque and buries the bars it is meant to be selecting.
        histogramOverlayColor: tint(palette["--color-accent"], 0.14),
        sliderBarBgd: palette["--color-border"],
        sliderBarColor: palette["--color-accent"],
        sliderBarHoverColor: palette["--color-accent"],
        sliderHandleColor: palette["--color-surface"],
        sliderHandleHoverColor: palette["--color-surface"],
        sliderInactiveBorderColor: palette["--color-border"],
        secondaryBtnBgd: palette["--color-border"],
        secondaryBtnBgdHover: palette["--color-accent"],
        secondaryBtnColor: palette["--color-ink"],
        // Shorter than Kepler's default. Kepler's widget floats over a map it
        // shares a screen with; ours is a band beneath one, and 78 pixels of
        // plot pushed the panel beside it out of alignment. The shape of the
        // record is legible well below that.
        rangePlotContainerH: 52,
        rangePlotH: 40,
      },
    };
  }, [mode]);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const frame = useRef<number | null>(null);

  /**
   * The range as milliseconds, whatever shape it arrived in.
   *
   * The URL carries a year, a month or a full date -- `1803`, `1840-06`,
   * `1847-03-12` -- and all three are legal. Parsing them as dates directly
   * gives NaN for the first two, which reaches Kepler as a brush over an empty
   * domain: no handles, no bars, and nothing in the console to say why. The
   * same resolver the rest of the atlas uses turns each into a real bound, and
   * a year as a start is January while a year as an end is December.
   */
  const value = useMemo<[number, number]>(
    () => [
      Date.parse(`${resolveBound(from, "start")}T00:00:00Z`),
      Date.parse(`${resolveBound(to, "end")}T00:00:00Z`),
    ],
    [from, to],
  );

  const spanDays = (EPOCH_END - EPOCH_START) / DAY;
  const bucket = bucketFor(spanDays);

  /**
   * The shape of the record over time, for whoever is chosen.
   *
   * Only the person: a magistrate or a convict has a span, and that span is
   * what the scrubber is for. A place does not. Places are ever-present --
   * Hobart is on the map in 1803 and in 1900 -- so filtering the histogram by
   * one made the timeline describe a location's paperwork rather than a life,
   * and choosing a district silently rewrote the years underneath everything.
   */
  const subject = useMemo(
    () => ({ magistrate: selection.magistrate, convict: selection.convict }),
    [selection.magistrate, selection.convict],
  );

  const density = useQuery({
    queryKey: ["atlas", "density", subject, bucket],
    queryFn: async () => {
      const response = await api.atlas.density.$get({
        query: {
          bucket,
          spanFrom: iso(EPOCH_START),
          spanTo: iso(EPOCH_END),
          ...subject,
        },
      });
      if (!response.ok) throw new Error("density failed");
      return response.json();
    },
    placeholderData: (previous) => previous,
  });

  /**
   * Kepler's histogram.
   *
   * Not the `bins` prop, which `TimeRangeSlider` ignores: it derives them from
   * `timeBins[dataId][interval]`, keyed by the interval named on `plotType`.
   * Feeding `bins` directly gets an axis and no bars, which is exactly what
   * the first version drew.
   */
  const timeBins = useMemo(() => {
    const buckets = density.data?.buckets ?? [];
    const bins = buckets.map((b, i) => {
      const next = buckets[i + 1];
      return {
        count: b.events,
        indexes: [],
        x0: Date.parse(`${b.start}T00:00:00Z`),
        x1: next ? Date.parse(`${next.start}T00:00:00Z`) : EPOCH_END,
      };
    });
    return { atlas: { [INTERVAL]: bins } };
  }, [density.data]);

  /**
   * Playback, on frames rather than on dates.
   *
   * The first version derived its step from the bucket, the bucket from the
   * range, and the range was what playback was changing -- so selecting a
   * narrow span made every frame advance a single day and the run took hours.
   * A fixed number of frames across a fixed span cannot fold in on itself.
   */
  useEffect(() => {
    if (!playing) return;

    /*
     * Pressing play with the whole period selected did nothing at all, and
     * looked like a broken button. There is nowhere for a window to travel
     * when it already spans everything -- so play opens one. A decade is wide
     * enough that a sparse record still has something in frame and narrow
     * enough that moving it is visibly movement.
     */
    const whole = EPOCH_END - EPOCH_START;
    const chosen = value[1] - value[0];
    const width = chosen > whole * 0.95 ? 10 * 365.25 * DAY : chosen;
    const frames = 60;
    const stride = (EPOCH_END - EPOCH_START - width) / frames;
    let at = width === chosen ? value[0] : EPOCH_START;

    const tick = () => {
      at += stride;
      if (at + width >= EPOCH_END) {
        setPlaying(false);
        onChange(iso(EPOCH_END - width), iso(EPOCH_END));
        return;
      }
      onChange(iso(at), iso(at + width));
      frame.current = window.setTimeout(tick, 360 / speed);
    };
    frame.current = window.setTimeout(tick, 360 / speed);
    return () => {
      if (frame.current !== null) window.clearTimeout(frame.current);
    };
    // The window's width is fixed when play is pressed; re-reading `value`
    // every frame is what made the band grow instead of travel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, speed]);

  const timeline = useMemo(
    () => ({
      domain: [EPOCH_START, EPOCH_END] as [number, number],
      value,
      speed,
      isAnimating: playing,
      timeFormat: "YYYY-MM-DD",
      defaultTimeFormat: "YYYY-MM-DD",
      timezone: "UTC",
      animationWindow: "free",
      step: DAY,
    }),
    [value, speed, playing],
  );

  return (
    /*
     * Kepler's playback controls are localised through react-intl and throw
     * without a provider above them. Its own catalogue goes in, rather than
     * ours: these are Kepler's strings for Kepler's buttons, and the atlas
     * has no translations for "animation window" to offer.
     */
    <IntlProvider locale="en" messages={keplerMessages.en}>
      <ThemeProvider theme={keplerTheme}>
        {/*
          Kepler's time widget: a panel over the map, not a strip bolted under
          it. The years being shown sit above the controls that change them,
          and speed sits up there with the dates rather than down among the
          transport buttons -- speed is a property of the playback, not a third
          thing to press next to play.
        */}
        {/*
          Square, bordered, on the page surface -- like every other surface in
          the atlas. The rounded corner and the drop shadow it had were
          Kepler's habits: its widget floats over a map it shares a screen
          with, and nothing else here floats.
        */}
        <div
          data-testid="scrubber"
          className="border-border bg-surface text-ink border-t px-3 pt-1.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pb-0.5">
            <span className="text-ink-muted text-xs">{m.time_label()}</span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-ink text-sm font-medium tabular-nums">
                {resolveBound(from, "start")} — {resolveBound(to, "end")}
              </span>
              {/* Speed belongs with the playback it describes, not among the
                  transport buttons as a third thing to press. */}
              <div className="border-border flex shrink-0 overflow-hidden rounded-md border">
                {SPEEDS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setSpeed(option)}
                    aria-pressed={speed === option}
                    className={`px-2 py-0.5 text-xs transition-colors ${
                      speed === option
                        ? "bg-accent text-accent-ink"
                        : "bg-surface text-ink-muted hover:bg-surface-raised"
                    }`}
                  >
                    {option}&times;
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex shrink-0 gap-1">
              <Button
                onClick={() => setPlaying((on) => !on)}
                aria-label={playing ? m.time_pause() : m.time_play()}
                title={playing ? m.time_pause() : m.time_play()}
                variant={playing ? "selected" : "default"}
                className="px-2 py-1"
              >
                {playing ? (
                  <PauseIcon className="size-4" />
                ) : (
                  <PlayIcon className="size-4" />
                )}
              </Button>
              <Button
                onClick={() => {
                  setPlaying(false);
                  onChange(iso(EPOCH_START), iso(EPOCH_END));
                }}
                aria-label={m.time_whole()}
                title={m.time_whole()}
                className="px-2 py-1"
              >
                <ArrowPathIcon className="size-4" />
              </Button>
            </div>

            <div className="min-w-0 flex-1">
              <TimeRangeSlider
                domain={[EPOCH_START, EPOCH_END]}
                value={value}
                step={DAY}
                timeBins={timeBins}
                plotType={{ type: "histogram", interval: INTERVAL, colorsByDataId: { atlas: bars } }}
                isAnimating={playing}
                isAnimatable
                hideTimeTitle
                timeFormat="YYYY-MM-DD"
                timezone="UTC"
                speed={speed}
                animationWindow="free"
                timeline={timeline as never}
                toggleAnimation={() => setPlaying((on) => !on)}
                updateAnimationSpeed={(next: number) => setSpeed(next)}
                onChange={(next: number[]) => onChange(iso(next[0]!), iso(next[1]!))}
              />
            </div>
          </div>
        </div>
      </ThemeProvider>
    </IntlProvider>
  );
}

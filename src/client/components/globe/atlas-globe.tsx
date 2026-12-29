import {
  Cartesian2,
  Cartesian3,
  CallbackProperty,
  Color,
  Ellipsoid,
  HeightReference,
  HorizontalOrigin,
  ImageryLayer,
  NearFarScalar,
  Rectangle,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  VerticalOrigin,
} from "cesium";
import { useEffect, useMemo, useRef } from "react";
/**
 * Cesium's own stylesheet, which is not optional.
 *
 * Without it `.cesium-viewer` has no height rule, so the widget collapses to
 * the canvas default of 300x150 inside a container that is the right size --
 * which reads as "Cesium is broken" rather than "a stylesheet is missing".
 */
import type { Viewer as CesiumViewer } from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import { Entity, Viewer, useCesium } from "resium";
import { readMapPalette } from "@/client/lib/map-theme";
import { createGroundImagery } from "./land-imagery";
import { createSheetImagery } from "./historic-imagery";
import { setPhotoreal } from "./photoreal";
import { MARK_ICONS, markImage } from "./mark-icons";
import type { SheetId } from "@/shared/sheets";
import { createTerrarumTerrain } from "./terrarium-terrain";
import { AtlasJourney, type JourneyStep } from "./atlas-journey";
import { useThemeMode } from "@/client/lib/theme";

export interface AtlasPlace {
  code: string;
  name: string | null;
  kind: "place" | "district";
  lat: number;
  lon: number;
  exact: boolean;
  placeType: string | null;
  events: number;
}

/**
 * Everything that has to happen once the viewer exists.
 *
 * A ref on `<Viewer>` is null on the first render, so an effect keyed on the
 * empty array runs before there is a viewer to configure -- which is why the
 * globe came up as a bare blue sphere with the camera at the origin. `useCesium`
 * is Resium's answer: a child inside the viewer always has one.
 */
function Setup({
  mode,
  onSelect,
  sheet,
  historic,
  photoreal,
}: {
  mode: string;
  onSelect: (code: string | null, kind: "place" | "district") => void;
  sheet: SheetId | null;
  historic: number;
  photoreal: { on: boolean; key: string | null };
}) {
  const { viewer } = useCesium();

  useEffect(() => {
    if (!viewer) return;
    const palette = readMapPalette();
    const scene = viewer.scene;

    scene.globe.baseColor = Color.fromCssColorString(palette["--color-map-sea"]);
    // Behind the globe is the page, not space -- the atlas sits in a document.
    scene.backgroundColor = Color.fromCssColorString(palette["--color-surface"]);
    // No starfield, no sun, no atmosphere: this is a data surface, not a
    // planetarium, and a lit horizon makes the marks near it unreadable.
    if (scene.skyBox) scene.skyBox.show = false;
    if (scene.sun) scene.sun.show = false;
    if (scene.moon) scene.moon.show = false;
    if (scene.skyAtmosphere) scene.skyAtmosphere.show = false;
    scene.globe.showGroundAtmosphere = false;
    scene.screenSpaceCameraController.enableCollisionDetection = false;

    /**
     * Let the world hide what is behind it.
     *
     * Cesium does not
     * depth-test against terrain by default, so marks on the far side of the
     * planet were drawn anyway: a crowd of pins stacked against the western
     * limb, sliding as the camera moved. Depth-testing puts them behind the
     * Earth where they are, and has the second effect of hiding a mark behind
     * the mountain it sits behind, which is also true.
     */
    scene.globe.depthTestAgainstTerrain = true;

    /**
     * No lighting.
     *
     * `enableLighting` was the obvious way to make terrain visible and it
     * cannot work here: `CustomHeightmapTerrainProvider` carries no vertex
     * normals, so Cesium shades against the smooth ellipsoid and a mountain
     * range lights identically to a billiard ball. The relief is computed into
     * the imagery instead, from the same elevation.
     */
    scene.globe.enableLighting = false;

    // Disable Cesium's default double-click flight to keep selection in control.
    viewer.cesiumWidget.screenSpaceEventHandler.removeInputAction(
      ScreenSpaceEventType.LEFT_DOUBLE_CLICK,
    );

    /**
     * Hold the viewer where a mark can reach it.
     *
     * A mark has to know whether the planet is in front of it, and that is a
     * question about the camera -- which React does not track and should not.
     * See `facesCamera` below.
     */
    liveViewer = viewer;

    // Cesium sizes its canvas from its container, and only when told.
    const observer = new ResizeObserver(() => viewer.resize());
    observer.observe(viewer.container as HTMLElement);
    viewer.resize();

    // Frame the island by its bounds rather than by a guessed height, so the
    // opening view is the same shape whatever the pane happens to be.
    viewer.camera.setView({
      destination: Rectangle.fromDegrees(143.4, -44.2, 149.4, -39.3),
    });

    /**
     * The behaviour harness drives the real interface and reads state back out
     * of it; without a handle on the viewer it can only look at pixels, and a
     * pixel cannot say how many marks were drawn or where the camera is.
     */
    (window as unknown as { __atlasGlobe?: unknown }).__atlasGlobe = viewer;

    return () => observer.disconnect();
  }, [viewer]);

  /**
   * Clicking a mark chooses it, and clicking the sea lets it go.
   *
   * Kept in a ref so the handler is installed once: rebuilding it on every
   * render would drop clicks between renders, and Cesium's handler holds the
   * canvas rather than React's tree.
   */
  const choose = useRef(onSelect);
  choose.current = onSelect;

  useEffect(() => {
    if (!viewer) return;
    const handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((click: { position: Cartesian2 }) => {
      const hit = viewer.scene.pick(click.position);
      const id = hit?.id?.id;
      if (typeof id !== "string" || !id.includes(":")) {
        // The sea. Letting go of a selection has to be as easy as making one.
        choose.current(null, "place");
        return;
      }
      const [kind, ...rest] = id.split(":");
      choose.current(rest.join(":"), kind === "district" ? "district" : "place");
    }, ScreenSpaceEventType.LEFT_CLICK);
    return () => handler.destroy();
  }, [viewer]);

  /**
   * Follow the theme.
   *
   * The palette is read from the live stylesheet, so it is only correct at the
   * moment it is read -- and the globe outlived a theme switch showing the
   * light sea under a dark application. The sphere's own colours are a
   * property to set; the ground has to be re-tiled, because its relief and its
   * sea are painted into the tiles themselves.
   */
  useEffect(() => {
    if (!viewer) return;
    const palette = readMapPalette();
    viewer.scene.globe.baseColor = Color.fromCssColorString(palette["--color-map-sea"]);
    viewer.scene.backgroundColor = Color.fromCssColorString(palette["--color-surface"]);
    viewer.imageryLayers.removeAll();
    viewer.imageryLayers.add(new ImageryLayer(createGroundImagery(palette)));
  }, [viewer, mode]);

  /**
   * The chosen sheet, over the ground.
   *
   * Rebuilt only when the sheet changes -- each is a different service with a
   * different depth, so they cannot share a layer.
   */
  useEffect(() => {
    if (!viewer || !sheet) return;
    const layer = new ImageryLayer(createSheetImagery(sheet));
    viewer.imageryLayers.add(layer);
    return () => {
      // The viewer may already be gone during teardown, and removing a layer
      // from a destroyed collection throws.
      if (!viewer.isDestroyed()) viewer.imageryLayers.remove(layer, true);
    };
  }, [viewer, sheet, mode]);

  /**
   * Google's photorealistic globe, shown and hidden rather than built and
   * destroyed. Creating a tileset is what Google bills; showing one is free.
   */
  useEffect(() => {
    if (!viewer) return;
    void setPhotoreal(viewer, photoreal.on, photoreal.key);
  }, [viewer, photoreal.on, photoreal.key]);

  /**
   * How strongly it is drawn.
   *
   * Its own effect, and only the alpha: rebuilding the layer to fade it would
   * throw away every tile already fetched and ask for them all again on each
   * drag of the slider.
   */
  useEffect(() => {
    if (!viewer || viewer.imageryLayers.length < 2) return;
    const layer = viewer.imageryLayers.get(viewer.imageryLayers.length - 1);
    layer.alpha = historic;
    layer.show = historic > 0;
  }, [viewer, historic, sheet, mode]);

  return null;
}

export function AtlasGlobe({
  places,
  selected,
  onSelect,
  journey,
  head,
  sheet,
  historic,
  photoreal,
}: {
  /** What the current selection answers with, and nothing else. */
  places: AtlasPlace[];
  /** The chosen mark's code, or null. Emphasis, never a filter. */
  selected: string | null;
  /** The code and the layer it came from: a bench is not a place. */
  onSelect: (code: string | null, kind: "place" | "district") => void;
  /** The selected person's dated stops. Empty when nobody is chosen. */
  journey: JourneyStep[];
  /** Where the scrubber has got to, as epoch milliseconds. */
  head: number;
  /** Which historical sheet is drawn over the ground, if any. */
  sheet: SheetId | null;
  /** How strongly it is drawn. */
  historic: number;
  /** Google's photorealistic globe, and the key permitting this session. */
  photoreal: { on: boolean; key: string | null };
}) {
  const mode = useThemeMode();
  // Nothing but the globe: Cesium's own widgets are its animation, timeline,
  // geocoder and base-layer picker, and every one of them would be a second
  // owner of state we hold in the URL.
  // The mesh and the relief share the same elevation tiles.
  const terrainProvider = useMemo(() => createTerrarumTerrain(), []);

  /**
   * The coast, as the globe's only imagery layer.
   *
   * Read once: the tokens come off the live stylesheet, which is a layout
   * read, and a new layer here would re-tile the whole globe on every render.
   */
  const { baseLayer, ink } = useMemo(() => {
    const palette = readMapPalette();
    return {
      baseLayer: new ImageryLayer(createGroundImagery(palette)),
      // Kept as CSS strings: these become SVG fills, not Cesium colours.
      ink: {
        place: palette["--color-accent"],
        district: palette["--color-ink-muted"],
        edge: palette["--color-ink"],
        surface: palette["--color-surface"],
      },
    };
  }, []);

  /**
   * The marks the selection answers with, and only those.
   *
   * Hide places without events in the current selection so unrelated marks
   * do not obscure the answer.
   */
  const drawn = useMemo(
    () => places.filter((place) => place.events > 0),
    [places],
  );

  const most = useMemo(
    () => Math.max(1, ...drawn.map((place) => place.events)),
    [drawn],
  );

  return (
    <Viewer
      full={false}
      // Absolute inside a positioned parent: a flex child with a percentage
      // height gives Cesium nothing to measure at the moment it is created.
      className="absolute inset-0"
      terrainProvider={terrainProvider}
      // Every widget off. They are Cesium's application, not ours.
      animation={false}
      timeline={false}
      baseLayerPicker={false}
      geocoder={false}
      homeButton={false}
      navigationHelpButton={false}
      sceneModePicker={false}
      fullscreenButton={false}
      infoBox={false}
      selectionIndicator={false}
      // Draw the coast from Terrain Tiles instead of loading Bing imagery.
      baseLayer={baseLayer}
    >
      <Setup
        mode={mode}
        onSelect={onSelect}
        sheet={sheet}
        historic={historic}
        photoreal={photoreal}
      />

      {/* Only when somebody is chosen: a journey belongs to a person. */}
      {journey.length > 1 ? <AtlasJourney steps={journey} head={head} /> : null}

      {drawn.map((place) => (
        <Entity
          /* A place and a district may share a name and code. */
          key={`${place.kind}:${place.code}`}
          id={`${place.kind}:${place.code}`}
          name={place.name ?? place.code}
          position={Cartesian3.fromDegrees(place.lon, place.lat)}
          billboard={markFor(place, most, selected, ink)}
        />
      ))}

    </Viewer>
  );
}


/**
 * The viewer, for the one question a mark has to ask about the camera.
 *
 * Module scope rather than a prop: `markFor` is called during render and needs
 * an answer that changes sixty times a second, which is not something to route
 * through React.
 */
let liveViewer: CesiumViewer | null = null;

/**
 * Is the planet standing in front of this mark?
 *
 * A dot product avoids driver-dependent depth-buffer behaviour. The ground
 * under a mark faces the camera when the camera is above that mark's horizon.
 */
const scratchNormal = new Cartesian3();
function facesCamera(at: Cartesian3): boolean {
  const viewer = liveViewer;
  if (!viewer) return true;
  const eye = viewer.camera.positionWC;
  Ellipsoid.WGS84.geodeticSurfaceNormal(at, scratchNormal);
  return (
    scratchNormal.x * (eye.x - at.x) +
      scratchNormal.y * (eye.y - at.y) +
      scratchNormal.z * (eye.z - at.z) >=
    0
  );
}

/**
 * What a mark looks like, and why.
 *
 * A place and a district are two different kinds of claim and must never share
 * a mark. A place is surveyed -- the record says the convict was there, so it
 * takes a pin, whose tip lands on the coordinate. A district's position is an
 * *inference*, the centroid of the places within it, standing for where a
 * bench sat -- so it takes a town hall, centred on nothing in particular
 * because that is honestly what it is.
 *
 * Both are sized by how many offences they carry, following the square root so
 * that area reads as quantity. Icons say *what kind of thing*; size says *how
 * much*; and the map needs both, which is why the glyph did not replace the
 * proportional mark, it took its shape.
 *
 * Selection changes what is drawn, not what a mark means. Choosing a
 * magistrate asks a narrower question and the map answers that one. The chosen
 * mark lifts and takes an ink edge.
 *
 */
function markFor(
  place: AtlasPlace,
  most: number,
  selected: string | null,
  ink: { place: string; district: string; edge: string; surface: string },
) {
  const isDistrict = place.kind === "district";
  const isChosen = place.code === selected;

  // Area reads as quantity, so the side follows the square root.
  const size = (12 + Math.sqrt(place.events / most) * 22) * (isChosen ? 1.4 : 1);

  const at = Cartesian3.fromDegrees(place.lon, place.lat);

  return {
    /*
     * Asked every frame, by Cesium, rather than written by us on a timer.
     *
     * Resium reapplies properties on every render. A callback keeps marks
     * on the far side hidden even when a query or playback updates the view.
     */
    show: new CallbackProperty(() => facesCamera(at), false),
    image: markImage(
      MARK_ICONS[isDistrict ? "bench" : "offence"],
      isDistrict ? ink.district : ink.place,
      isChosen ? ink.edge : ink.surface,
    ),
    width: size,
    height: size,
    /*
     * A pin points at its coordinate from above; a town hall sits on it. Get
     * this wrong and every offence is drawn half a mark north of where it
     * happened.
     */
    verticalOrigin: isDistrict ? VerticalOrigin.CENTER : VerticalOrigin.BOTTOM,
    horizontalOrigin: HorizontalOrigin.CENTER,
    /*
     * On the ground, not at sea level. A mark on the ellipsoid sits at zero
     * metres while the terrain around it rises to seven hundred, so zooming in
     * buried the marks inside the hillsides they belong to.
     */
    heightReference: HeightReference.CLAMP_TO_GROUND,
    /*
     * Smaller with distance, and steeply.
     *
     * A glyph says what kind of thing a mark is, which is worth its space up
     * close but obscures nearby marks at island scale. Falling to
     * two fifths by the time the island fits the screen keeps the pattern of
     * settlement readable, and the glyph is there the moment anyone goes in
     * to look at one.
     */
    scaleByDistance: new NearFarScalar(2.0e4, 1.25, 9.0e5, 0.4),
  };
}

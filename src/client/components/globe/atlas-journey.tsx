import {
  Cartesian2,
  Cartesian3,
  CallbackPositionProperty,
  CallbackProperty,
  Color,
  HorizontalOrigin,
  Math as CesiumMath,
  Matrix4,
  PolylineDashMaterialProperty,
  Transforms,
  VerticalOrigin,
} from "cesium";
import { useEffect, useMemo, useRef } from "react";
import { useCesium } from "resium";
import { readMapPalette } from "@/client/lib/map-theme";
import { arrowImage } from "./journey-trail";

/** One dated stop on a person's record. */
export interface JourneyStep {
  code: string;
  name: string | null;
  lat: number;
  lon: number;
  year: number;
  on: string | null;
  events: number;
}

/**
 * A person's route, and where they had got to.
 *
 * Three things are drawn, and they are deliberately not the same thing.
 *
 * The **stops** are records: this person, this place, this date. They are
 * drawn solid.
 *
 * The **joins** between them are not records. A convict at Hobart in March and
 * at Oatlands in September was not, so far as the archive knows, anywhere in
 * particular in between -- so the line between two stops is dashed. It says
 * "these two are connected", not "they walked this way". Drawing inference the
 * same as evidence is how a map ends up asserting more than its sources do,
 * and it is the same rule as the `exact` flag on a place.
 *
 * The **head** is where the scrubber has got to, with an arrow pointing the way
 * they were next going. It only appears while there is somewhere to go.
 *
 * Positions sit behind a `CallbackProperty` so moving the head never rebuilds
 * the entity; segments are geodesic so a voyage does not cut through the
 * planet; and the occluded parts dim rather than disappear, because a route
 * across Tasmania passes behind mountains at almost every camera angle and a
 * line that vanishes there reads as missing data.
 */
export function AtlasJourney({
  steps,
  head,
}: {
  steps: JourneyStep[];
  /** Where the scrubber has got to, as epoch milliseconds. */
  head: number;
}) {
  const { viewer } = useCesium();

  /** The head, in a ref: the render callbacks read it every frame. */
  const at = useRef(head);
  at.current = head;

  const route = useMemo(() => {
    const placed = steps.filter(
      (s) => Number.isFinite(s.lat) && Number.isFinite(s.lon),
    );
    return placed.map((step) => ({
      ...step,
      // A stop with only a year is dated to its start; the scrubber's own
      // resolver does the same, so a year means January in both places.
      when: Date.parse(`${step.on ?? `${step.year}-01-01`}T00:00:00Z`),
      position: Cartesian3.fromDegrees(step.lon, step.lat),
    }));
  }, [steps]);

  useEffect(() => {
    if (!viewer || route.length === 0) return;

    const palette = readMapPalette();
    const journey = Color.fromCssColorString(palette["--color-journey"]);
    const ink = Color.fromCssColorString(palette["--color-ink"]);
    const surface = Color.fromCssColorString(palette["--color-surface"]);

    /** Where the subject is at the head, interpolated between its two stops. */
    const positionAt = (when: number): Cartesian3 | undefined => {
      if (when <= route[0]!.when) return route[0]!.position;
      const last = route[route.length - 1]!;
      if (when >= last.when) return last.position;
      for (let i = 1; i < route.length; i++) {
        const a = route[i - 1]!;
        const b = route[i]!;
        if (when > b.when) continue;
        const span = b.when - a.when;
        const t = span > 0 ? (when - a.when) / span : 0;
        return Cartesian3.lerp(a.position, b.position, t, new Cartesian3());
      }
      return last.position;
    };

    const drawn: { id: string }[] = [];

    // The whole route, dashed: connected, not walked.
    const whole = viewer.entities.add({
      id: "journey-route",
      polyline: {
        positions: route.map((s) => s.position),
        width: 2,
        // Dashes are the honest mark for a join nobody recorded.
        material: new PolylineDashMaterialProperty({
          color: journey.withAlpha(0.85),
          dashLength: 12,
        }),
        // Behind a mountain it dims rather than vanishes: a missing line reads
        // as missing evidence.
        depthFailMaterial: new PolylineDashMaterialProperty({
          color: journey.withAlpha(0.35),
          dashLength: 12,
        }),
        clampToGround: false,
        arcType: 1, // GEODESIC: London to Hobart is not a straight chord.
      },
    });
    drawn.push(whole);

    // The part already travelled, solid and heavier, redrawn every frame from
    // the head rather than by rebuilding the entity.
    const travelled = viewer.entities.add({
      id: "journey-travelled",
      polyline: {
        positions: new CallbackProperty(() => {
          const when = at.current;
          const so_far = route.filter((s) => s.when <= when).map((s) => s.position);
          const now = positionAt(when);
          if (now && so_far.length) so_far.push(now);
          return so_far.length > 1 ? so_far : [];
        }, false),
        width: 4,
        material: journey,
        depthFailMaterial: journey.withAlpha(0.4),
        arcType: 1,
      },
    });
    drawn.push(travelled);

    // The stops themselves: these are the records.
    for (const [index, step] of route.entries()) {
      drawn.push(
        viewer.entities.add({
          id: `journey-stop-${index}-${step.code}`,
          position: step.position,
          point: {
            pixelSize: 9,
            color: new CallbackProperty(
              () => (step.when <= at.current ? journey : journey.withAlpha(0.35)),
              false,
            ),
            outlineColor: surface,
            outlineWidth: 2,
          },
        }),
      );
    }

    /**
     * The arrow at the head.
     *
     * A billboard is a camera-facing quad, so "point the way they were going"
     * has to be worked out in screen space -- a bearing rotated in world space
     * points somewhere else the moment the camera moves. The course is built as
     * a probe in the local east-north-up frame, pushed into world coordinates,
     * and projected onto the camera's own axes. Window y grows downward, which
     * is why the up component is negated.
     */
    let heading = 0;
    const arrow = viewer.entities.add({
      id: "journey-head",
      // A position that moves every frame needs Cesium's positional callback,
      // not the general one -- the general one is not a PositionProperty and
      // the entity silently never appears.
      position: new CallbackPositionProperty(() => positionAt(at.current), false),
      billboard: {
        image: arrowImage(journey.toCssHexString(), surface.toCssHexString()),
        width: 26,
        height: 26,
        horizontalOrigin: HorizontalOrigin.CENTER,
        verticalOrigin: VerticalOrigin.CENTER,
        // Zero, not the surface normal: the rotation below is already in
        // screen space, and an aligned axis would fight it.
        alignedAxis: Cartesian3.ZERO,
        rotation: new CallbackProperty(() => {
          const when = at.current;
          const here = positionAt(when);
          const next = route.find((s) => s.when > when);
          if (!here || !next) return heading;

          const bearing = bearingBetween(here, next.position);
          const frame = Transforms.eastNorthUpToFixedFrame(here);
          const forward = Matrix4.multiplyByPointAsVector(
            frame,
            new Cartesian3(Math.sin(bearing) * 2000, Math.cos(bearing) * 2000, 0),
            new Cartesian3(),
          );
          const camera = viewer.scene.camera;
          const dx = Cartesian3.dot(forward, camera.rightWC);
          const dy = -Cartesian3.dot(forward, camera.upWC);
          const next_heading = Math.atan2(-dx, -dy);

          // A deadband, so sub-degree noise does not make the arrow shiver.
          const delta = Math.atan2(
            Math.sin(next_heading - heading),
            Math.cos(next_heading - heading),
          );
          if (Math.abs(delta) > CesiumMath.toRadians(1.5)) heading = next_heading;
          return heading;
        }, false),
        // Never buried by the ground it is travelling over.
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        pixelOffset: new Cartesian2(0, 0),
      },
    });
    drawn.push(arrow);

    return () => {
      for (const entity of drawn) viewer.entities.removeById(entity.id);
    };
  }, [viewer, route]);

  return null;
}

/** Initial bearing from one point to another, in radians east of north. */
function bearingBetween(from: Cartesian3, to: Cartesian3): number {
  const frame = Matrix4.inverse(
    Transforms.eastNorthUpToFixedFrame(from),
    new Matrix4(),
  );
  const local = Matrix4.multiplyByPoint(frame, to, new Cartesian3());
  return Math.atan2(local.x, local.y);
}

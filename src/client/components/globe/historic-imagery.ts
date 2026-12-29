import { Rectangle, UrlTemplateImageryProvider } from "cesium";
import { SHEETS, type SheetId } from "@/shared/sheets";

/**
 * The historical sheets, drawn over the ground as it is now.
 *
 * This is the right ground for the atlas in a way a modern basemap never is.
 * An offence recorded in Hobart in 1841 happened on a street that existed in
 * 1841, next to buildings that existed in 1841 -- and half of them do not exist
 * now. A dot on a modern coastline says where; these say where among what.
 *
 * Every sheet comes from the Tasmanian government's LIST, already georeferenced
 * and already cached in the same Web Mercator scheme as our terrain, and every
 * one is read through our own proxy so the browser contacts nobody else.
 *
 * Drawn over the relief rather than instead of it: a sheet is flat, the terrain
 * underneath gives it shape, and where a sheet has nothing the relief shows
 * through.
 */

/**
 * Tasmania, from the services' own declared extent. Without a rectangle Cesium
 * asks for tiles across the whole globe and takes a 404 for every one.
 */
const TASMANIA = Rectangle.fromDegrees(140.2, -44.4, 151.9, -38.9);

// The LIST publishes different copyright text on each MapServer.
export function sheetLicence(id: SheetId) {
  if (["topo", "topo-grey", "air-2024", "simple", "hillshade"].includes(id)) {
    return { name: "CC BY 3.0 AU", url: "https://creativecommons.org/licenses/by/3.0/au/" };
  }
  if (/^(air-\d{4}|tasmap\d+)$/.test(id)) {
    return { name: "CC BY-NC-ND 3.0 AU", url: "https://creativecommons.org/licenses/by-nc-nd/3.0/au/" };
  }
  return {
    name: "LIST Web Services terms",
    url: "https://listdata.thelist.tas.gov.au/public/LISTWebServicesTermsConditions.pdf",
  };
}

export function createSheetImagery(id: SheetId): UrlTemplateImageryProvider {
  const sheet = SHEETS.find((candidate) => candidate.id === id)!;
  const licence = sheetLicence(id);
  return new UrlTemplateImageryProvider({
    url: `/${sheet.id}/{z}/{x}/{y}.png`,
    rectangle: TASMANIA,
    maximumLevel: sheet.deepest,
    minimumLevel: sheet.shallowest,
    credit: `${sheet.label}, the LIST © State of Tasmania. <a href="${licence.url}">${licence.name}</a>`,
  });
}

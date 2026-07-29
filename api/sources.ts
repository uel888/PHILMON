import { json } from "./_lib/respond.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function handler(_req: Request): Promise<Response> {
  return json({
    sources: [
      { id: "usgs",      displayName: "USGS Earthquakes",         description: "USGS GeoJSON feed (M4.5+/wk, post-filtered to M≥5.0)" },
      { id: "pagasa",    displayName: "PAGASA Tropical Cyclones", description: "Philippine tropical cyclone bulletins via RSS" },
      { id: "reliefweb", displayName: "GDACS Disasters",         description: "UN GDACS global disaster alerts (multi-type)" },
    ],
  });
}

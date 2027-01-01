import official from "./names.json";
import artifacts from "./artifact-names.json";

export function artifactName(key:string): string {
  return Object.hasOwn(artifacts,key) ? (artifacts as Record<string,string>)[key] : "";
}


export function standardName(display: string): string {
  return Object.hasOwn(official, display) ? (official as Record<string, string>)[display] : display;
}

export function searchNames(e: { display_name: string; name: string; alias?: string }) {
  return [...new Set([e.display_name, standardName(e.display_name), e.name, ...([e.name,e.display_name,standardName(e.display_name)].includes("长斧")?["转转斧"]:[]), ...(e.alias || "").split(/[、,，/|；;\s]+/)].filter(n => n && n !== "—"))];
}

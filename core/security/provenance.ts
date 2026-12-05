/* Data provenance — every security artifact in VYOM is explicitly labeled so
   it can never be mistaken for live telemetry when it is not. The UI renders
   these labels on every alert, incident, IOC, and evidence item. */

export type DataProvenance = "live" | "simulated" | "lab" | "historical" | "unknown";

export const PROVENANCE_LABELS: Record<DataProvenance, string> = {
  live: "LIVE",
  simulated: "SIMULATED",
  lab: "LAB",
  historical: "HISTORICAL",
  unknown: "UNKNOWN",
};

export function provenanceLabel(p: DataProvenance): string {
  return PROVENANCE_LABELS[p];
}
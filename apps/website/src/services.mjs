/**
 * What a visitor can tick on the request form. The keys are the ones Crewdesk accepts
 * (WEBSITE_SERVICES in packages/shared/src/website.ts); a test in the API keeps the two lists the same.
 */
export const FORM_SERVICES = [
  { key: "lawn-care-program", label: "Six-visit lawn care program" },
  { key: "weed-control", label: "Weed control" },
  { key: "fertilization", label: "Fertilization" },
  { key: "grub-control", label: "Grub control" },
  { key: "flea-tick", label: "Flea and tick" },
  { key: "core-aeration", label: "Core aeration" },
  { key: "soil-testing", label: "Soil testing" },
  { key: "mole-cricket", label: "Mole cricket control" },
];

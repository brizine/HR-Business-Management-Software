/**
 * The services a request can be about, named and ordered as the site shows them. The keys are the ones
 * Crewdesk accepts (WEBSITE_SERVICES in packages/shared/src/website.ts); a test in the API keeps the two
 * lists the same.
 */
export const FORM_SERVICES = [
  { key: "lawn-care-program", label: "Eco Lawn Service" },
  { key: "grub-control", label: "Grub Control" },
  { key: "flea-tick", label: "Flea & Tick Control" },
  { key: "mole-cricket", label: "Mole Cricket Control" },
  { key: "core-aeration", label: "Core Aeration" },
  { key: "soil-testing", label: "Soil Test" },
  { key: "weed-control", label: "Weed Control" },
  { key: "fertilization", label: "Fertilization" },
];

/**
 * The six services, in the order the Our Services tiles run: address, the name on the tile, the full name,
 * the tile's photo and the key the forms send.
 */
export const SERVICES = [
  { path: "/eco-lawn-service/", tile: "Lawn Service", name: "Eco Lawn Service", photo: "tileLawn", key: "lawn-care-program" },
  { path: "/grub-control/", tile: "Grub", name: "Grub Control", photo: "tileGrub", key: "grub-control" },
  { path: "/flea-tick-control/", tile: "Flea & Tick", name: "Flea & Tick Control", photo: "tileFlea", key: "flea-tick" },
  { path: "/mole-cricket-control/", tile: "Mole Cricket", name: "Mole Cricket Control", photo: "tileMole", key: "mole-cricket" },
  { path: "/core-aeration/", tile: "Core Aeration", name: "Core Aeration", photo: "tileAeration", key: "core-aeration" },
  { path: "/soil-test/", tile: "Soil Test", name: "Soil Test", photo: "tileSoil", key: "soil-testing" },
];

/** What a Start Service form (requestForm kind "start"; the page itself is gone) offers, in the order the company's form has always listed them. */
export const START_SERVICES = ["lawn-care-program", "core-aeration", "grub-control", "flea-tick", "soil-testing", "mole-cricket"];

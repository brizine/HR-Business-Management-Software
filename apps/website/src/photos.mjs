/**
 * The photos the site uses. They are the ones on the company's current website. A photo saved in
 * public/photos is served from the site itself; until then the page shows it from the current website's
 * address, and the build counts it as still to bring over (see fetch-photos.mjs). The files are not kept
 * in the code repository.
 */
import { html, raw } from "./html.mjs";

export const OLD_UPLOADS = "https://prospraylawns.com/wp-content/uploads/";

/**
 * file: its name once saved in public/photos. from: where it is on the current site. w, h: the size it is
 * saved at, which is the current site's file or, for the few wide ones, smaller (never bigger).
 */
export const PHOTOS = {
  hero: { file: "home-family-on-lawn.jpg", from: "2018/02/web3-feet-foot-children-child-grass-relax-field-shutterstock-1.jpg", w: 620, h: 310, alt: "" },
  technician: { file: "technician.jpg", from: "2018/02/Jarrett-Web-574x1024.jpg", w: 574, h: 1024, alt: "A Pro Spray lawn technician in a green company shirt, giving a thumbs up" },
  blades: { file: "blades-of-grass.jpg", from: "2018/02/BladesOfGrass2.jpg", w: 952, h: 265, alt: "" },
  servicesBg: { file: "services-background.jpg", from: "2018/02/prospray-services-background.jpg", w: 1280, h: 854, quality: 68, alt: "" },
  bandGrass: { file: "band-grass.jpg", from: "2017/06/inner_bg.jpg", w: 1600, h: 171, quality: 70, alt: "" },
  bandHills: { file: "band-hills.jpg", from: "2018/02/Grass-PicAbout-e1519332435918.jpg", w: 1600, h: 400, quality: 70, alt: "" },
  tileLawn: { file: "tile-lawn-service.jpg", from: "elementor/thumbs/lawncaretech_10453812-nlsavggt74q36mgquxe0n9x97574jldje0is38c2yg.jpg", w: 513, h: 300, alt: "A lawn care technician treating a weed free lawn" },
  tileGrub: { file: "tile-grub.jpg", from: "elementor/thumbs/Grub-Service-nls9hj9e7wduk6zadcjc7vfxef9bqb6r6x6ei6ctfc.jpg", w: 513, h: 300, alt: "A white grub in a handful of soil" },
  tileFlea: { file: "tile-flea-tick.jpg", from: "2018/02/prospray-fleatick.jpg", w: 513, h: 300, alt: "A happy dog lying on a green lawn" },
  tileMole: { file: "tile-mole-cricket.jpg", from: "elementor/thumbs/mole_cricket_pest_control-e1518479819394-nls96tvkdtq8aesng431yv3xt26exthosl5jjfkqdw.jpg", w: 513, h: 290, alt: "Mole cricket mounds across a lawn" },
  tileAeration: { file: "tile-core-aeration.jpg", from: "elementor/thumbs/aeratinglawns-e1518477250523-nls7br46ofwnttynk85qe01rrkmvrzedhxqxuvombc.jpg", w: 513, h: 300, alt: "A core aerator pulling plugs from a lawn" },
  tileSoil: { file: "tile-soil-test.jpg", from: "elementor/thumbs/soil_test_prospray-lawn_care-nls9wpdmin5fxmy0selkyjmqjahkygesy07ibxv308.jpg", w: 513, h: 300, alt: "A soil core sample taken from a lawn" },
  grub: { file: "grub.jpg", from: "2018/02/grub.jpg", w: 640, h: 512, alt: "A white grub curled into a C shape" },
  dog: { file: "dog-on-lawn.jpg", from: "2018/02/dog.jpg", w: 770, h: 500, alt: "A pet dog playing on a weed free lawn" },
  moleCricket: { file: "mole-cricket.jpg", from: "2018/02/Mole_cricket02-1024x489.jpg", w: 1024, h: 489, alt: "A mole cricket, showing its wide front legs made for digging" },
  aerate: { file: "core-aeration.jpg", from: "2016/01/aerate-1024x438.jpg", w: 1024, h: 438, alt: "How core aeration lets air, water and nutrients reach the roots" },
  soil: { file: "soil-test.jpg", from: "2018/02/soil_test_prospray-lawn_care.jpg", w: 581, h: 367, alt: "A lawn soil core sample" },
  house: { file: "house-and-lawn.jpg", from: "elementor/thumbs/landscaping5_015-e1519602055800-nmev4gagpzp5qxpq06iqndw5llw1rdl1hb3yvx79z4.jpg", w: 960, h: 640, alt: "A house with a beautiful weed free lawn" },
  family: { file: "children-and-puppy.jpg", from: "2018/02/boyGirlPuppy_lawn-1024x683.jpg", w: 1024, h: 683, alt: "Children and a puppy playing on a beautiful lawn" },
  guarantee: { file: "guarantee-badge.png", from: "elementor/thumbs/About-Page_-Guarantee-e1519342130515-nm9mlsucsufaa1vhikblnb28f6n25vumzzq5odcv84.png", w: 450, h: 450, alt: "100% Satisfaction Guaranteed" },
};

/** Where a photo is served from for this build, and whether that is the site itself. */
export function photoSrc(ctx, key) {
  const p = PHOTOS[key];
  const local = ctx.hasPublic(`photos/${p.file}`);
  if (!local && !ctx.pending.photos.some((x) => x.file === p.file && x.page === ctx.page.path)) {
    ctx.pending.photos.push({ page: ctx.page.path, file: p.file, want: `${p.alt || "Background photo"} (shown from the current website for now)`, size: `${p.w} × ${p.h}` });
  }
  return { ...p, src: local ? ctx.href(`/photos/${p.file}`) : `${OLD_UPLOADS}${p.from}`, local };
}

/** A photo on the page. `eager` is for the first thing a visitor sees; everything else waits until it is scrolled to. */
export function pic(ctx, key, { cls, eager, alt } = {}) {
  const p = photoSrc(ctx, key);
  return html`<img${cls ? raw(` class="${cls}"`) : ""} src="${p.src}" width="${p.w}" height="${p.h}" alt="${alt ?? p.alt}"${eager ? raw(' fetchpriority="high"') : raw(' loading="lazy" decoding="async"')}>`;
}

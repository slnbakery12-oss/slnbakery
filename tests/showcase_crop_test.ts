import assert from "node:assert/strict";
import {
  DEFAULT_HERO_SLIDE,
  DEFAULT_SHOWCASE_CROP,
  getShowcaseCropImageStyle,
  normalizeShowcaseCrop,
  type ShowcasePromotion,
} from "../src/data.ts";

Deno.test("Showcase Crop: normalizeShowcaseCrop handles legacy null/undefined records", () => {
  assert.deepEqual(normalizeShowcaseCrop(null), DEFAULT_SHOWCASE_CROP);
  assert.deepEqual(normalizeShowcaseCrop(undefined), { x: 50, y: 50, zoom: 1 });
  assert.deepEqual(normalizeShowcaseCrop({}), { x: 50, y: 50, zoom: 1 });
  assert.deepEqual(normalizeShowcaseCrop({ x: 25 }), { x: 25, y: 50, zoom: 1 });
});

Deno.test("Showcase Crop: normalizeShowcaseCrop clamps out-of-bounds coordinates and zoom", () => {
  assert.deepEqual(normalizeShowcaseCrop({ x: -20, y: 150, zoom: 0.4 }), {
    x: 0,
    y: 100,
    zoom: 1,
  });
  assert.deepEqual(normalizeShowcaseCrop({ x: 33.333, y: 66.667, zoom: 4 }), {
    x: 33.33,
    y: 66.67,
    zoom: 2.5,
  });
});

Deno.test("Showcase Crop: getShowcaseCropImageStyle generates independent desktop and mobile styles", () => {
  const legacyStyle = getShowcaseCropImageStyle(DEFAULT_HERO_SLIDE.desktop_crop);
  assert.deepEqual(legacyStyle, {
    objectPosition: "50% 50%",
    transform: "none",
    transformOrigin: "50% 50%",
  });

  const promo: ShowcasePromotion = {
    ...DEFAULT_HERO_SLIDE,
    id: "promo-1",
    image_url: "https://example.com/cake.jpg",
    desktop_crop: { x: 70, y: 40, zoom: 1.5 },
    mobile_crop: { x: 30, y: 80, zoom: 1.25 },
  };

  const desktopStyle = getShowcaseCropImageStyle(promo.desktop_crop);
  const mobileStyle = getShowcaseCropImageStyle(promo.mobile_crop);

  assert.deepEqual(desktopStyle, {
    objectPosition: "70% 40%",
    transform: "scale(1.5)",
    transformOrigin: "70% 40%",
  });
  assert.deepEqual(mobileStyle, {
    objectPosition: "30% 80%",
    transform: "scale(1.25)",
    transformOrigin: "30% 80%",
  });
});

Deno.test("Showcase Crop: src/lib/supabase.ts persists and maps desktop_crop and mobile_crop", () => {
  const supabaseTs = Deno.readTextFileSync("src/lib/supabase.ts");
  assert.match(supabaseTs, /desktop_crop\?: ShowcaseImageCrop \| null;/);
  assert.match(supabaseTs, /mobile_crop\?: ShowcaseImageCrop \| null;/);
  assert.match(supabaseTs, /function mapShowcasePromotionRecord/);
  assert.match(supabaseTs, /desktop_crop: input\.desktop_crop \? normalizeShowcaseCrop\(input\.desktop_crop\) : null/);
  assert.match(supabaseTs, /mobile_crop: input\.mobile_crop \? normalizeShowcaseCrop\(input\.mobile_crop\) : null/);
});

Deno.test("Showcase Crop: src/App.tsx renders responsive desktop/mobile crops and mounts ShowcaseCropEditor", () => {
  const appTsx = Deno.readTextFileSync("src/App.tsx");
  assert.match(appTsx, /getShowcaseCropImageStyle\(currentPromo\.mobile_crop\)/);
  assert.match(appTsx, /getShowcaseCropImageStyle\(currentPromo\.desktop_crop\)/);
  assert.match(appTsx, /<ShowcaseCropEditor/);
});

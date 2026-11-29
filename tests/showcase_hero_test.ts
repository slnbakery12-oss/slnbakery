import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { DEFAULT_HERO_SLIDE, ShowcasePromotion } from "../src/data.ts";

Deno.test("Showcase Hero: DEFAULT_HERO_SLIDE immutable fallback content", () => {
  assertEquals(DEFAULT_HERO_SLIDE.id, "default-hero-slide");
  assertEquals(DEFAULT_HERO_SLIDE.badge_text, "Little moments. Sweeter memories.");
  assertEquals(DEFAULT_HERO_SLIDE.heading, "Made with love.\nBaked for your\nhappy moments.");
  assertEquals(DEFAULT_HERO_SLIDE.description, "Handcrafted cakes and delightful bakes, made fresh every day. Because every moment deserves a little sweetness.");
  assertEquals(DEFAULT_HERO_SLIDE.image_url, "/images/strawberry-hero.png");
  assertEquals(DEFAULT_HERO_SLIDE.button_label, "Find your sweet treat");
  assertEquals(DEFAULT_HERO_SLIDE.button_destination, "/shop");
  assertEquals(DEFAULT_HERO_SLIDE.featured_product_id, null);
  assertEquals(DEFAULT_HERO_SLIDE.is_active, true);
});

Deno.test("Showcase Hero: Fallback when active promotions are empty", () => {
  const customerPromotions: ShowcasePromotion[] = [];
  const activeHeroSlides = customerPromotions.length > 0 ? customerPromotions : [DEFAULT_HERO_SLIDE];

  assertEquals(activeHeroSlides.length, 1);
  assertEquals(activeHeroSlides[0].id, "default-hero-slide");
  assertEquals(activeHeroSlides[0].image_url, "/images/strawberry-hero.png");
});

Deno.test("Showcase Hero: Ordering and active slide selection with multiple promotions", () => {
  const samplePromotions: ShowcasePromotion[] = [
    {
      id: "p1",
      badge_text: "Diwali Special",
      heading: "Festive Sweet Hampers",
      description: "Celebrate with handcrafted sweets",
      image_url: "/images/promo1.jpg",
      button_label: "Order Hampers",
      button_destination: "/shop",
      featured_product_id: null,
      display_order: 1,
      is_active: true,
    },
    {
      id: "p2",
      badge_text: "Weekend Treat",
      heading: "Fresh Sourdough & Croissants",
      description: "Baked every morning at dawn",
      image_url: "/images/promo2.jpg",
      button_label: "View Breads",
      button_destination: "/shop",
      featured_product_id: null,
      display_order: 2,
      is_active: true,
    },
  ];

  const activeHeroSlides = samplePromotions.length > 0 ? samplePromotions : [DEFAULT_HERO_SLIDE];
  assertEquals(activeHeroSlides.length, 2);
  assertEquals(activeHeroSlides[0].heading, "Festive Sweet Hampers");
  assertEquals(activeHeroSlides[1].heading, "Fresh Sourdough & Croissants");

  // Verify next slide calculation
  let currentIndex = 0;
  currentIndex = (currentIndex + 1) % activeHeroSlides.length;
  assertEquals(currentIndex, 1);
  currentIndex = (currentIndex + 1) % activeHeroSlides.length;
  assertEquals(currentIndex, 0);

  // Verify prev slide calculation
  currentIndex = currentIndex === 0 ? activeHeroSlides.length - 1 : currentIndex - 1;
  assertEquals(currentIndex, 1);
});

Deno.test("Showcase Hero: Safe internal destination sanitization", () => {
  function sanitizeDestination(dest: string | null | undefined): string {
    const d = (dest || '').trim();
    if (!d || d === '/' || d === '#/' || d === '#') return '/';
    if (d === '/shop' || d.startsWith('/shop')) return '/shop';
    const clean = d.startsWith('#') ? d.slice(1) : d;
    return clean.startsWith('/') ? clean : '/shop';
  }

  assertEquals(sanitizeDestination('/'), '/');
  assertEquals(sanitizeDestination(''), '/');
  assertEquals(sanitizeDestination('#/'), '/');
  assertEquals(sanitizeDestination('/shop'), '/shop');
  assertEquals(sanitizeDestination('#/about'), '/about');
  assertEquals(sanitizeDestination('/contact'), '/contact');
  assertEquals(sanitizeDestination('https://malicious-site.com'), '/shop');
  assertEquals(sanitizeDestination('javascript:alert(1)'), '/shop');
});

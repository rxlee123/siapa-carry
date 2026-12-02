/**
 * Settings that differ between the two Instances (ADR-0002).
 *
 * The Santai Repo changes only this file, README.md and the icon, so merges
 * from the ILMU Repo stay clean. Everything else must be the same code.
 */
export type InstanceSettings = {
  /** The Product's name on this Instance, shown in the header and page titles. */
  name: string;
  /** Language when the visitor has no `lang` cookie. `auto` reads Accept-Language. */
  defaultLocale: "auto" | "en" | "ms";
  /** CSP `frame-ancestors` value, or null to send none (Santai previews apps in a frame). */
  frameAncestors: string | null;
  /** This Instance's public repo, linked from the footer. */
  sourceUrl: string;
  /** The Team's public email for privacy and data deletion questions. */
  contactEmail: string;
  /** AI provider disclosed on /privacy. Set this to the provider used by this Instance. */
  aiProviderName: string;
  /** Provider region disclosed on /privacy, or null if no region is specified. */
  aiProviderRegion: string | null;
  /** Whether this Instance supports reading photos and scanned Briefs with AI. */
  imageBriefs: boolean;
};

export const instance: InstanceSettings = {
  name: "Siapa Carry?",
  defaultLocale: "auto",
  frameAncestors: "'none'",
  sourceUrl: "https://github.com/rxlee123/siapa-carry",
  contactEmail: "hello@siapacarry.rxlee.com",
  aiProviderName: "ILMU",
  aiProviderRegion: "Malaysia",
  imageBriefs: true,
};

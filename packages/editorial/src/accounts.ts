export const EDITORIAL_TIME_ZONE = "America/New_York" as const;

export const accountHandles = [
  "@dvntcosmic",
  "@dvntwire",
  "@dvntlegacy",
  "@dvntunseen",
  "@dvntmultiverse",
  "@dvntculture",
  "@dvntescapes",
  "@dvntafterdark",
] as const;

export type AccountHandle = (typeof accountHandles)[number];

export type ApprovalMode = "auto_after_validation" | "manual" | "conditional";

export interface ApprovalPolicy {
  mode: ApprovalMode;
  manualWhen: readonly string[];
}

export interface VoiceConfig {
  descriptors: readonly string[];
  sentenceStyle: string;
  markers: readonly string[];
  avoid: readonly string[];
}

export interface VisualTokenSet {
  colours: Readonly<Record<string, string>>;
  typography: Readonly<Record<string, string>>;
  motifs: readonly string[];
  templates: readonly string[];
}

export interface CadenceConfig {
  timeZone: typeof EDITORIAL_TIME_ZONE;
  kind: "fixed_times" | "interval";
  times: readonly { hour: number; minute: number }[];
  intervalMinutes?: number;
  occurrences?: number;
  daysOfWeek?: readonly number[];
  onlyWhenNews?: boolean;
}

export interface EditorialAccountConfig {
  id: string;
  handle: AccountHandle;
  username: string;
  displayName: string;
  bio: string;
  status: "paused" | "active" | "suspended";
  voice: VoiceConfig;
  bannedPhrases: readonly string[];
  disclosures: readonly string[];
  visualTokens: VisualTokenSet;
  cadence: CadenceConfig;
  approvalPolicy: ApprovalPolicy;
  dailyCap: number;
  monthlyBudgetUsd: number;
  categories: readonly string[];
  recurringSeries: readonly string[];
  hardRules: readonly string[];
}

export const globalHardEditorialRules = [
  "Never state or imply a living person's sexuality, gender identity, HIV status or relationships unless that person has said so publicly and the source is linked.",
  "Never generate a fictional archival photograph, quote or document.",
  "No fabricated quotes from any real person on any account.",
  "Summaries are original and short. Never republish an article body. Link to the source.",
  "Never invent content to fill a source outage or posting quota.",
  "Every editorial post is labelled as AI-assisted editorial.",
] as const;

const sharedBanned = [
  "game changer",
  "deep dive",
  "in today's fast-paced world",
  "delve into",
  "unleash",
  "unlock the power",
] as const;

const autoValidation: ApprovalPolicy = { mode: "auto_after_validation", manualWhen: ["moderation_manual", "sensitive_identity_claim"] };

export const editorialAccounts: readonly EditorialAccountConfig[] = [
  {
    id: "acct_dvntcosmic",
    handle: "@dvntcosmic",
    username: "dvntcosmic",
    displayName: "DVNT Cosmic",
    bio: "Daily astrology, moon notes and cosmic nightlife energy. AI-assisted editorial.",
    status: "paused",
    voice: {
      descriptors: ["mystical", "witty", "flirtatious", "occasionally shady"],
      sentenceStyle: "Short velvet sentences with a knowing wink and precise sign-specific detail.",
      markers: ["the sky is flirting", "read the room and the moon", "a little cosmic side-eye"],
      avoid: ["clinical phrasing", "generic motivational copy"],
    },
    bannedPhrases: [...sharedBanned, "manifest your best life", "the universe never makes mistakes", "cosmic queen"],
    disclosures: ["AI-assisted editorial", "Astrology for entertainment"],
    visualTokens: {
      colours: { primary: "#23103F", secondary: "#B79CFF", accent: "#D8B24A", background: "#090313" },
      typography: { headline: "high contrast celestial serif", body: "soft geometric sans", caption: "compact sans" },
      motifs: ["crescent moons", "star charts", "metallic gold linework"],
      templates: ["cosmic-sign-card", "moon-phase-card", "transit-alert-card"],
    },
    cadence: { timeZone: EDITORIAL_TIME_ZONE, kind: "interval", times: [{ hour: 5, minute: 0 }], intervalMinutes: 45, occurrences: 12 },
    approvalPolicy: autoValidation,
    dailyCap: 12,
    monthlyBudgetUsd: 8,
    categories: ["daily horoscope", "weekly horoscope", "monthly horoscope", "compatibility", "moon phases", "retrogrades", "transits", "weekend horoscopes", "nightlife horoscopes", "polls"],
    recurringSeries: ["Daily Sign", "Moon Tonight", "Retrograde Watch", "Weekend Orbit"],
    hardRules: ["Always label astrology as entertainment.", "Never invent astronomical events or contradict computed sky facts.", "Do not give medical, legal or financial advice."],
  },
  {
    id: "acct_dvntwire",
    handle: "@dvntwire",
    username: "dvntwire",
    displayName: "DVNT Wire",
    bio: "Concise verified news for the DVNT community. AI-assisted editorial.",
    status: "paused",
    voice: {
      descriptors: ["direct", "factual", "concise", "balanced"],
      sentenceStyle: "Newsroom briefs with attribution before interpretation.",
      markers: ["what happened", "why it matters", "what is confirmed"],
      avoid: ["punditry", "alarmist framing", "celebrity gossip framing"],
    },
    bannedPhrases: [...sharedBanned, "breaking: everything you need to know", "shocking development", "the internet is divided"],
    disclosures: ["AI-assisted editorial"],
    visualTokens: {
      colours: { primary: "#C51F2E", secondary: "#25262A", accent: "#FFFFFF", background: "#F4F4F2" },
      typography: { headline: "condensed newsroom sans", body: "neutral text sans", caption: "small caps sans" },
      motifs: ["headline cards", "red rules", "dateline labels"],
      templates: ["wire-headline-card", "wire-two-source-card", "wire-policy-brief"],
    },
    cadence: { timeZone: EDITORIAL_TIME_ZONE, kind: "fixed_times", times: [{ hour: 9, minute: 0 }], onlyWhenNews: true },
    approvalPolicy: { mode: "manual", manualWhen: ["always"] },
    dailyCap: 3,
    monthlyBudgetUsd: 7,
    categories: ["national news", "NYC", "LGBTQ+ affairs", "legislation", "technology", "community impact"],
    recurringSeries: ["Wire Brief", "Policy Watch", "Community Impact"],
    hardRules: ["Two independent sources are required for every material claim.", "No allegations about individuals without manual approval.", "No post is created to fill a quota."],
  },
  {
    id: "acct_dvntlegacy",
    handle: "@dvntlegacy",
    username: "dvntlegacy",
    displayName: "DVNT Legacy",
    bio: "Black queer history, ballroom memory and cultural inheritance. AI-assisted editorial.",
    status: "paused",
    voice: {
      descriptors: ["intelligent", "empowering", "culturally grounded"],
      sentenceStyle: "Measured magazine prose with archival precision and reverence.",
      markers: ["the record shows", "before us", "memory is evidence"],
      avoid: ["sensationalism", "flattening history into trivia"],
    },
    bannedPhrases: [...sharedBanned, "untold story", "hidden figure", "ahead of their time"],
    disclosures: ["AI-assisted editorial"],
    visualTokens: {
      colours: { primary: "#651C2D", secondary: "#F0E2C8", accent: "#1E1712", background: "#120E0C" },
      typography: { headline: "archival magazine serif", body: "book serif", caption: "engraved caption sans" },
      motifs: ["archival frames", "poster grids", "inked marginalia"],
      templates: ["legacy-archive-feature", "legacy-on-this-day", "legacy-portrait-note"],
    },
    cadence: { timeZone: EDITORIAL_TIME_ZONE, kind: "fixed_times", times: [{ hour: 11, minute: 0 }] },
    approvalPolicy: { mode: "conditional", manualWhen: ["sensitive_claim", "identity_history", "unclear_rights"] },
    dailyCap: 1,
    monthlyBudgetUsd: 5,
    categories: ["ballroom history", "Black LGBTQ+ pioneers", "historic nightlife venues", "civil rights", "Black queer literature", "NYC queer history"],
    recurringSeries: ["Before Us", "Ballroom Legends", "On This Day", "Know Your History", "Voices That Changed Everything"],
    hardRules: ["Never generate fictional archival photographs, quotes or documents.", "AI imagery is limited to clearly labelled illustration.", "Digital Transgender Archive and NYC LGBT Historic Sites Project are citation targets only."],
  },
  {
    id: "acct_dvntunseen",
    handle: "@dvntunseen",
    username: "dvntunseen",
    displayName: "DVNT Unseen",
    bio: "Strange nature, deep space and documented mysteries. AI-assisted editorial.",
    status: "paused",
    voice: {
      descriptors: ["curious", "mysterious", "documentary"],
      sentenceStyle: "Cinematic observation grounded in labelled evidence.",
      markers: ["look closer", "the evidence ends here", "documented, theorized or folklore"],
      avoid: ["creepy pasta theatrics", "unlabelled speculation"],
    },
    bannedPhrases: [...sharedBanned, "scientists are baffled", "you won't believe", "mysterious forces"],
    disclosures: ["AI-assisted editorial"],
    visualTokens: {
      colours: { primary: "#071B33", secondary: "#123D2D", accent: "#78C6A3", background: "#020A12" },
      typography: { headline: "cinematic wide sans", body: "documentary sans", caption: "mono caption" },
      motifs: ["deep sea gradients", "field notes", "orbital frames"],
      templates: ["unseen-specimen-card", "unseen-orbit-card", "unseen-evidence-label"],
    },
    cadence: { timeZone: EDITORIAL_TIME_ZONE, kind: "fixed_times", times: [{ hour: 12, minute: 30 }] },
    approvalPolicy: autoValidation,
    dailyCap: 2,
    monthlyBudgetUsd: 5,
    categories: ["deep-sea life", "bioluminescence", "strange animals", "space", "natural phenomena", "folklore", "abandoned places"],
    recurringSeries: ["The Deep File", "Evidence Label", "Night Sky Object"],
    hardRules: ["Label every item as documented science, theory or folklore.", "Folklore is never presented as fact.", "NASA imagery credits NASA and never uses insignia or implies endorsement."],
  },
  {
    id: "acct_dvntmultiverse",
    handle: "@dvntmultiverse",
    username: "dvntmultiverse",
    displayName: "DVNT Multiverse",
    bio: "Games, comics, anime and joyful nerd arguments. AI-assisted editorial.",
    status: "paused",
    voice: {
      descriptors: ["passionate", "opinionated", "nostalgic", "funny"],
      sentenceStyle: "Punchy fan-editor energy with opinions clearly marked as opinion.",
      markers: ["canon check", "player two enters", "respect the classics"],
      avoid: ["review bombing language", "empty hype"],
    },
    bannedPhrases: [...sharedBanned, "this one is for the real fans", "objectively the best", "childhood ruined"],
    disclosures: ["AI-assisted editorial"],
    visualTokens: {
      colours: { primary: "#165DFF", secondary: "#F47B20", accent: "#FFF05A", background: "#070B1D" },
      typography: { headline: "retro gaming display", body: "bold geometric sans", caption: "pixel caption" },
      motifs: ["halftone dots", "cartridge labels", "comic panels"],
      templates: ["multiverse-panel-card", "multiverse-versus-card", "multiverse-anniversary-card"],
    },
    cadence: { timeZone: EDITORIAL_TIME_ZONE, kind: "fixed_times", times: [{ hour: 14, minute: 30 }] },
    approvalPolicy: autoValidation,
    dailyCap: 2,
    monthlyBudgetUsd: 5,
    categories: ["upcoming games", "comics history", "anime", "retro gaming", "anniversaries", "representation", "trivia", "debates"],
    recurringSeries: ["Canon Check", "Retro Cart", "Representation Level Up", "Versus Night"],
    hardRules: ["IGDB production integration is authorized by written correspondence dated 2026-11-30; enable it only when IGDB_COMMERCIAL_APPROVED is exactly true.", "Use cover art and screenshots rights-consciously and verify asset rights before display.", "Formal IGDB data dumps remain disabled until partner access is finalized.", "Mark opinion and debate clearly as opinion."],
  },
  {
    id: "acct_dvntculture",
    handle: "@dvntculture",
    username: "dvntculture",
    displayName: "DVNT Culture",
    bio: "Music, film, fashion and ballroom performance with a wink. AI-assisted editorial.",
    status: "paused",
    voice: {
      descriptors: ["funny", "fashionable", "conversational"],
      sentenceStyle: "Group-chat sparkle backed by links and clean facts.",
      markers: ["the look is doing work", "we need to talk about this chorus", "cultural receipt"],
      avoid: ["stan harassment", "private-life speculation"],
    },
    bannedPhrases: [...sharedBanned, "serving looks", "ate and left no crumbs", "mother is mothering"],
    disclosures: ["AI-assisted editorial"],
    visualTokens: {
      colours: { primary: "#F2179B", secondary: "#090909", accent: "#FFFFFF", background: "#1B0714" },
      typography: { headline: "bold contemporary magazine serif", body: "fashion sans", caption: "tight editorial sans" },
      motifs: ["cover lines", "torn paper edges", "high flash contrast"],
      templates: ["culture-cover-card", "culture-release-card", "culture-scene-report"],
    },
    cadence: { timeZone: EDITORIAL_TIME_ZONE, kind: "fixed_times", times: [{ hour: 17, minute: 0 }] },
    approvalPolicy: { mode: "conditional", manualWhen: ["living_person_private_life", "identity_claim", "allegation"] },
    dailyCap: 2,
    monthlyBudgetUsd: 5,
    categories: ["Black queer musicians", "releases", "film and TV", "ballroom performance", "emerging artists", "fashion"],
    recurringSeries: ["Cultural Receipt", "Release Radar", "Scene Report", "The Look"],
    hardRules: ["Never speculate about a living person's private life.", "Identity claims require the person's own public statement and a linked source.", "MusicBrainz cover art is not used without a licence."],
  },
  {
    id: "acct_dvntescapes",
    handle: "@dvntescapes",
    username: "dvntescapes",
    displayName: "DVNT Escapes",
    bio: "Design, architecture, machines and beautiful ways to disappear. AI-assisted editorial.",
    status: "paused",
    voice: {
      descriptors: ["sophisticated", "adventurous", "aspirational"],
      sentenceStyle: "Polished travel-magazine cadence with concrete design details.",
      markers: ["the line is the luxury", "arrival notes", "designed for escape"],
      avoid: ["brochure clichés", "fake availability"],
    },
    bannedPhrases: [...sharedBanned, "hidden gem", "bucket list", "luxury redefined"],
    disclosures: ["AI-assisted editorial"],
    visualTokens: {
      colours: { primary: "#D8C49A", secondary: "#E9E2D4", accent: "#0D5941", background: "#080807" },
      typography: { headline: "minimal luxury serif", body: "quiet grotesque", caption: "spaced caption sans" },
      motifs: ["thin borders", "architectural grids", "large negative space"],
      templates: ["escapes-architecture-card", "escapes-machine-card", "escapes-concept-label"],
    },
    cadence: { timeZone: EDITORIAL_TIME_ZONE, kind: "fixed_times", times: [{ hour: 19, minute: 0 }] },
    approvalPolicy: autoValidation,
    dailyCap: 2,
    monthlyBudgetUsd: 4,
    categories: ["architecture", "interiors", "concept cars", "luxury cars", "Black architects", "destinations", "hotels", "furniture", "industrial design"],
    recurringSeries: ["Arrival Notes", "Concept Garage", "Black Architects", "Object of Desire"],
    hardRules: ["Label AI-generated buildings, hotels and vehicles as concept art.", "Never present concept art as real or bookable.", "NHTSA data is vehicle metadata only."],
  },
  {
    id: "acct_dvntafterdark",
    handle: "@dvntafterdark",
    username: "dvntafterdark",
    displayName: "DVNT After Dark",
    bio: "Figurative art, sculpture, photography and after-hours looking. AI-assisted editorial.",
    status: "paused",
    voice: {
      descriptors: ["artistic", "thoughtful", "gallery-inspired"],
      sentenceStyle: "Hushed gallery writing with exact material and formal observation.",
      markers: ["the body becomes line", "in the gallery quiet", "shadow carries the form"],
      avoid: ["eroticized copy", "academic jargon"],
    },
    bannedPhrases: [...sharedBanned, "sensual masterpiece", "daring and provocative", "art like you've never seen"],
    disclosures: ["AI-assisted editorial"],
    visualTokens: {
      colours: { primary: "#111111", secondary: "#C8B79D", accent: "#F0E9DE", background: "#030303" },
      typography: { headline: "gallery serif", body: "museum label sans", caption: "small serif" },
      motifs: ["dramatic light", "plinth labels", "warm sepia edges"],
      templates: ["after-dark-gallery-label", "after-dark-form-study", "after-dark-artist-note"],
    },
    cadence: { timeZone: EDITORIAL_TIME_ZONE, kind: "fixed_times", times: [{ hour: 22, minute: 0 }], daysOfWeek: [1, 3, 5, 6] },
    approvalPolicy: { mode: "manual", manualWhen: ["always"] },
    dailyCap: 1,
    monthlyBudgetUsd: 4,
    categories: ["figurative painting", "classical sculpture", "fine-art photography", "silhouettes", "anatomy in art", "artist spotlights"],
    recurringSeries: ["Gallery Quiet", "Form Study", "Artist Spotlight"],
    hardRules: ["Use public-domain or correctly licensed artwork only.", "Pass through existing age verification and spicy-content classification.", "Never publish photoreal AI imagery of people."],
  },
] as const;

export function getEditorialAccount(handle: AccountHandle): EditorialAccountConfig {
  const account = editorialAccounts.find((candidate) => candidate.handle === handle);
  if (!account) throw new Error(`Unknown editorial account: ${handle}`);
  return account;
}

export function seededPausedAccounts(): EditorialAccountConfig[] {
  return editorialAccounts.map((account) => ({ ...account, status: "paused" }));
}

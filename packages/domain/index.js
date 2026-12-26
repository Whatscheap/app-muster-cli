// Generated: the rules the CLI shares with App Muster. Changes here are written over.
const PLATFORM_LABEL = { ios: "iOS", android: "Android" };
const storeOf = (platform) => platform === "ios" ? "apple" : "google";
const platformOf = (store) => store === "apple" ? "ios" : "android";
const DAY_MS = 86400000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function toUtc(day) {
    const [y, m, d] = day.slice(0, 10).split("-").map(Number);
    return Date.UTC(y, m - 1, d);
}
function daysBetween(from, to) {
    return Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
}
const monthDay = (day) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
const formatDay = (day) => `${monthDay(day)}, ${day.slice(0, 4)}`;
const YES_NO$1 = [
    { value: "false", label: "No" },
    { value: "true", label: "Yes" }
];
const SIGN_IN_SETS = 5;
const SIGN_IN_FIELDS = [
    ["name", "Name"],
    ["username", "Username, email or phone number"],
    ["password", "Password", "password"],
    ["other", "Any other information"]
];
const APP_ACCESS = "app-content.app-access";
const RESTRICTED = { questionId: APP_ACCESS, value: "restricted" };
const AGE_GROUPS = [
    { value: "0-5", label: "Age 5 and under" },
    { value: "6-8", label: "Ages 6-8" },
    { value: "9-12", label: "Ages 9-12" },
    { value: "13-15", label: "Ages 13-15" },
    { value: "16-17", label: "Ages 16-17" },
    { value: "18+", label: "Ages 18 and over" }
];
const app = (id, declaration, text, more = {}) => ({
    id: `app-content.${id}`,
    sheet: "app-content",
    store: "google",
    delivery: "console",
    declaration,
    text,
    ...more
});
const iarc = (id, text, more = {}) => ({ id: `iarc.${id}`, sheet: "iarc", store: "google", delivery: "console", declaration: "content-rating", text, ...more });
const PLAY_DECLARATION_QUESTIONS = [
    app("privacy-policy", "privacy-policy", "Privacy policy URL", { format: "url", notCopied: true }),
    app("app-access", "sign-in", "Is sign-in needed?", {
        options: [
            { value: "restricted", label: "Yes: all or some functionality is restricted" },
            { value: "all", label: "No: all functionality is available without special access" }
        ],
        defaultValue: "restricted"
    }),
    ...Array.from({ length: SIGN_IN_SETS }, (_, i) => SIGN_IN_FIELDS.map(([field, text, format]) => ({ ...app(`sign-in.${i + 1}.${field}`, "sign-in", text, { group: `Instructions ${i + 1}`, when: RESTRICTED, optional: true, notCopied: true }), ...format ? { format } : {} }))).flat(),
    app("ads", "ads", "Does the app contain ads?", { options: YES_NO$1, defaultValue: "false" }),
    iarc("email", "Email address", { format: "email" }),
    iarc("category", "Category", {
        options: [
            { value: "reference", label: "Reference, news or educational" },
            { value: "social", label: "Social or communication" },
            { value: "entertainment", label: "Entertainment" },
            { value: "utility", label: "Utility, productivity, communication or other" },
            { value: "game", label: "Game" }
        ],
        defaultValue: "utility"
    }),
    iarc("violence", "Violence", { options: YES_NO$1, defaultValue: "false" }),
    iarc("sexuality", "Sexuality", { options: YES_NO$1, defaultValue: "false" }),
    iarc("language", "Crude language", { options: YES_NO$1, defaultValue: "false" }),
    iarc("substances", "Controlled substances", { options: YES_NO$1, defaultValue: "false" }),
    iarc("interaction", "Users can interact or exchange content", { options: YES_NO$1, defaultValue: "false" }),
    iarc("location", "Shares the user\u2019s location with other users", { options: YES_NO$1, defaultValue: "false" }),
    iarc("purchases", "Allows buying digital goods", { options: YES_NO$1, defaultValue: "false" }),
    iarc("gambling", "Gambling or simulated gambling", { options: YES_NO$1, defaultValue: "false" }),
    app("target-age", "target-audience", "Target age groups", { options: AGE_GROUPS, multiple: true, defaultValue: "18+" }),
    app("news", "news", "Is it a news or magazine app?", { options: YES_NO$1, defaultValue: "false" }),
    app("government", "government", "Is it made by or for a government?", { options: YES_NO$1, defaultValue: "false" }),
    app("financial", "financial", "Does it offer financial features?", { options: YES_NO$1, defaultValue: "false" }),
    app("health", "health", "Does it have health features?", { options: YES_NO$1, defaultValue: "false" }),
    app("advertising-id", "advertising-id", "Does it use the advertising ID?", { options: YES_NO$1, defaultValue: "false" })
];
const isAsked = (q, valueOf) => !q.when || valueOf(q.when.questionId) === q.when.value;
const SHEET_NAME = {
    "age-rating": "Age rating",
    "app-privacy": "App Privacy",
    "export-compliance": "Export compliance",
    "data-safety": "Data safety",
    iarc: "Content ratings",
    "app-content": "App content",
    "app-compliance": "App Compliance"
};
const LEVELS = [
    { value: "NONE", label: "None" },
    { value: "INFREQUENT", label: "Infrequent" },
    { value: "FREQUENT", label: "Frequent" }
];
const YES_NO = [
    { value: "false", label: "No" },
    { value: "true", label: "Yes" }
];
const AGE_RATING = [
    ["violenceCartoonOrFantasy", "Cartoon or fantasy violence", "level"],
    ["violenceRealistic", "Realistic violence", "level"],
    ["violenceRealisticProlongedGraphicOrSadistic", "Prolonged, graphic or sadistic realistic violence", "level"],
    ["gunsOrOtherWeapons", "Guns or other weapons", "level"],
    ["profanityOrCrudeHumor", "Profanity or crude humor", "level"],
    ["matureOrSuggestiveThemes", "Mature or suggestive themes", "level"],
    ["horrorOrFearThemes", "Horror or fear themes", "level"],
    ["medicalOrTreatmentInformation", "Medical or treatment information", "level"],
    ["alcoholTobaccoOrDrugUseOrReferences", "Alcohol, tobacco or drug use or references", "level"],
    ["sexualContentOrNudity", "Sexual content or nudity", "level"],
    ["sexualContentGraphicAndNudity", "Graphic sexual content and nudity", "level"],
    ["gamblingSimulated", "Simulated gambling", "level"],
    ["contests", "Contests", "level"],
    ["gambling", "Gambling with real money", "yes-no"],
    ["lootBox", "Loot boxes", "yes-no"],
    ["unrestrictedWebAccess", "Unrestricted web access", "yes-no"],
    ["userGeneratedContent", "User-generated content", "yes-no"],
    ["messagingAndChat", "Messaging and chat", "yes-no"],
    ["socialMedia", "Social media", "yes-no"],
    ["socialMediaAgeRestricted", "Social media disabled for users under 13", "yes-no", "socialMedia"],
    ["sharedLocation", "Shares location with other people", "yes-no"],
    ["advertising", "Advertising", "yes-no"],
    ["parentalControls", "Parental controls", "yes-no"],
    ["ageAssurance", "Age assurance", "yes-no"],
    ["healthOrWellnessTopics", "Health or wellness topics", "yes-no"],
    ["datingAndRelationships", "Dating and relationships", "yes-no"]
];
const AGE_RATING_NEEDED = ["parentalControls", "ageAssurance", "messagingAndChat", "advertising", "userGeneratedContent", "healthOrWellnessTopics"];
const PRIVACY_TYPES = [
    ["Contact info", ["Name", "Email address", "Phone number", "Physical address", "Other contact info"]],
    ["Health and fitness", ["Health", "Fitness"]],
    ["Financial info", ["Payment info", "Credit info", "Other financial info"]],
    ["Location", ["Precise location", "Coarse location"]],
    ["Sensitive info", ["Sensitive info"]],
    ["Contacts", ["Contacts"]],
    ["User content", ["Emails or text messages", "Photos or videos", "Audio data", "Gameplay content", "Customer support", "Other user content"]],
    ["Browsing history", ["Browsing history"]],
    ["Search history", ["Search history"]],
    ["Identifiers", ["User ID", "Device ID"]],
    ["Purchases", ["Purchase history"]],
    ["Usage data", ["Product interaction", "Advertising data", "Other usage data"]],
    ["Diagnostics", ["Crash data", "Performance data", "Other diagnostic data"]],
    ["Surroundings", ["Environment scanning"]],
    ["Body", ["Hands", "Head"]],
    ["Other data", ["Other data types"]]
];
const PRIVACY_OPTIONS = [
    { value: "not-collected", label: "Not collected" },
    { value: "linked", label: "Collected, linked to the person" },
    { value: "not-linked", label: "Collected, not linked to the person" },
    { value: "linked-tracking", label: "Collected, linked and used for tracking" },
    { value: "not-linked-tracking", label: "Collected, not linked, used for tracking" },
    { value: "collected", label: "Collected, linked or not still to say" },
    { value: "collected-tracking", label: "Collected, used for tracking, linked or not still to say" }
];
const DECLARATIONS = [
    ["MEDICAL_DEVICE", "medical-device", "Regulated medical device", "Registered or cleared as one in the EU, the UK or the US"],
    ["AIGENERATEFD1DE", "ai-content", "AI-generated or synthetic content", "Chatbots, image or video generation, voice or face changes in China mainland"],
    ["SECURITYASF395E", "security-assessment", "Security assessment", "AI-generated content or end-to-end encrypted messaging in China mainland"]
];
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const COMPLIANCE_QUESTIONS = [
    ...AGE_RATING.map(([key, text, kind, onYes]) => ({
        id: `age-rating.${key}`,
        sheet: "age-rating",
        store: "apple",
        delivery: "api",
        key,
        text,
        options: kind === "level" ? LEVELS : YES_NO,
        defaultValue: kind === "level" ? "NONE" : "false",
        ...onYes ? { when: { questionId: `age-rating.${onYes}`, value: "true" } } : {}
    })),
    {
        id: "export-compliance.non-exempt",
        sheet: "export-compliance",
        store: "apple",
        delivery: "api",
        key: "usesNonExemptEncryption",
        text: "Uses its own encryption (not just HTTPS)?",
        options: YES_NO
    },
    ...PRIVACY_TYPES.flatMap(([group, types]) => types.map((text) => ({ id: `app-privacy.${slug(text)}`, sheet: "app-privacy", store: "apple", delivery: "console", group, text, options: PRIVACY_OPTIONS, defaultValue: "not-collected" }))),
    ...DECLARATIONS.map(([key, id, text, about]) => ({ id: `app-compliance.${id}`, sheet: "app-compliance", store: "apple", delivery: "api", key, text, about, options: YES_NO })),
    ...PLAY_DECLARATION_QUESTIONS
];
const AGE_RATING_QUESTIONS = COMPLIANCE_QUESTIONS.filter((q) => q.sheet === "age-rating");
function ageRatingRuledOut(valueOf) {
    const said = ageRatingSaid(valueOf);
    return AGE_RATING_QUESTIONS.filter((q) => q.when && said(q.when.questionId) !== void 0 && !isAsked(q, said));
}
const ageRatingSaid = (valueOf) => (id) => {
    const value = valueOf(AGE_RATING_QUESTIONS.find((q) => q.id === id).key);
    return value === null || value === void 0 ? void 0 : String(value);
};
const SCREENSHOT_SIZES = {
    iphone: { width: 1320, height: 2868, label: "iPhone 6.9\u2033" },
    ipad: { width: 2064, height: 2752, label: "iPad 13\u2033" },
    android: { width: 1080, height: 1920, label: "Android phone" },
    "android-7": { width: 1152, height: 2048, label: "Android tablet 7\u2033" },
    "android-10": { width: 1440, height: 2560, label: "Android tablet 10\u2033" },
    "duo-outer": { width: 1398, height: 2034, label: "iPhone Duo outer display" },
    "duo-inner": { width: 2007, height: 2853, label: "iPhone Duo inner display" }
};
const APPLE_CATEGORIES = [
    { id: "HEALTH_AND_FITNESS", label: "Health & Fitness" },
    { id: "LIFESTYLE", label: "Lifestyle" },
    { id: "FOOD_AND_DRINK", label: "Food & Drink" },
    { id: "EDUCATION", label: "Education" },
    { id: "BUSINESS", label: "Business" },
    { id: "SHOPPING", label: "Shopping" },
    { id: "SOCIAL_NETWORKING", label: "Social Networking" },
    { id: "SPORTS", label: "Sports" },
    { id: "TRAVEL", label: "Travel" },
    { id: "MEDICAL", label: "Medical" },
    { id: "NEWS", label: "News" },
    { id: "ENTERTAINMENT", label: "Entertainment" },
    { id: "MUSIC", label: "Music" },
    { id: "PRODUCTIVITY", label: "Productivity" },
    { id: "REFERENCE", label: "Reference" },
    { id: "UTILITIES", label: "Utilities" },
    { id: "FINANCE", label: "Finance" },
    { id: "BOOKS", label: "Books" }
];
const GOOGLE_CATEGORIES = [
    { id: "HEALTH_AND_FITNESS", label: "Health & Fitness" },
    { id: "LIFESTYLE", label: "Lifestyle" },
    { id: "FOOD_AND_DRINK", label: "Food & Drink" },
    { id: "EDUCATION", label: "Education" },
    { id: "BUSINESS", label: "Business" },
    { id: "SHOPPING", label: "Shopping" },
    { id: "SOCIAL", label: "Social" },
    { id: "SPORTS", label: "Sports" },
    { id: "TRAVEL_AND_LOCAL", label: "Travel & Local" },
    { id: "MEDICAL", label: "Medical" },
    { id: "NEWS_AND_MAGAZINES", label: "News & Magazines" },
    { id: "ENTERTAINMENT", label: "Entertainment" },
    { id: "MUSIC_AND_AUDIO", label: "Music & Audio" },
    { id: "PRODUCTIVITY", label: "Productivity" },
    { id: "EVENTS", label: "Events" },
    { id: "TOOLS", label: "Tools" },
    { id: "FINANCE", label: "Finance" },
    { id: "BOOKS_AND_REFERENCE", label: "Books & Reference" }
];
const PLAY_CONSOLE_URL = "https://play.google.com/console";
function compareVersions(a, b) {
    const [pa, pb] = [versionParts(a), versionParts(b)];
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (d !== 0)
            return d;
    }
    return 0;
}
const versionParts = (v) => v.split(".").map((part) => Number(/\d+/.exec(part)?.[0] ?? 0));
const OLDER_LEVELS = { INFREQUENT_OR_MILD: "INFREQUENT", FREQUENT_OR_INTENSE: "FREQUENT" };
const ageRatingValue = (raw) => OLDER_LEVELS[raw] ?? raw;
function ageRatingValues(declaration) {
    return Object.entries(declaration ?? {}).flatMap(([key, raw]) => {
        const question = COMPLIANCE_QUESTIONS.find((q) => q.sheet === "age-rating" && q.key === key);
        if (!question?.options)
            return [];
        const value = ageRatingValue(String(raw));
        return [{ questionId: question.id, value, known: question.options.some((o) => o.value === value) }];
    });
}
function ageRatingAnswersFrom(declaration) {
    const ruledOut = new Set(ageRatingRuledOut((key) => declaration?.[key]).map((q) => q.id));
    return ageRatingValues(declaration).flatMap(({ questionId, value, known }) => known && !ruledOut.has(questionId) ? [{ questionId, value }] : []);
}
function ageRatingAnswered(declaration, questionId) {
    const found = ageRatingValues(declaration).find((v) => v.questionId === questionId);
    if (!found || found.value.trim() === "")
        return false;
    return found.known ? true : void 0;
}
const APPLE_REQUIREMENTS = "https://developer.apple.com/news/upcoming-requirements/";
const DEADLINE_CHECK_TYPES = [
    { type: "ios-sdk-at-least", label: "Built with an iOS SDK", platform: "ios", example: { type: "ios-sdk-at-least", version: "26" }, refusedBy: { apple: APPLE_REQUIREMENTS } },
    { type: "ios-min-os-at-least", label: "Lowest iOS it runs on", platform: "ios", example: { type: "ios-min-os-at-least", version: "15" }, refusedBy: { apple: APPLE_REQUIREMENTS } },
    { type: "android-target-sdk-at-least", label: "Target API level", platform: "android", example: { type: "android-target-sdk-at-least", level: 36 }, refusedBy: { google: "https://support.google.com/googleplay/android-developer/answer/11926878" } },
    { type: "android-16kb-pages", label: "16 KB memory pages", platform: "android", example: { type: "android-16kb-pages" }, refusedBy: { google: "https://developer.android.com/guide/practices/page-sizes" } },
    { type: "android-permission-not-used", label: "Permissions it asks for", platform: "android", example: { type: "android-permission-not-used", permissions: [] } },
    { type: "answers-in-store", label: "Answers in the store", example: { type: "answers-in-store", questionIds: [] }, refusedBy: { apple: APPLE_REQUIREMENTS } },
    { type: "play-vitals-below", label: "Crash or ANR rate", platform: "android", example: { type: "play-vitals-below", metric: "crash", percent: 1.09 } }
];
const VITALS_METRIC_LABEL = { crash: "User-perceived crash rate", anr: "User-perceived ANR rate" };
const REQUIREMENT_PLACES = {
    "android-vitals": { store: "google", label: "Android vitals", url: `${PLAY_CONSOLE_URL}/developers/app/vitals/metrics/overview` }
};
const placeOf = (def) => !def.check && def.place && REQUIREMENT_PLACES[def.place]?.store === def.store ? def.place : void 0;
const deadlineCheckInfo = (type) => DEADLINE_CHECK_TYPES.find((t) => t.type === type);
const refusesSubmissions = (def) => !def.hurtsLiveApps && !def.tookWithout && !!def.check && !!deadlineCheckInfo(def.check.type)?.refusedBy?.[def.store];
const permissionName = (p) => p.trim().replace(/^android\.permission\./, "");
const questionOf$1 = (id) => COMPLIANCE_QUESTIONS.find((q) => q.id === id);
function checkReadsBuild(check) {
    return !!check && check.type !== "answers-in-store" && check.type !== "play-vitals-below";
}
const ofAgeRating = (id) => questionOf$1(id)?.sheet === "age-rating";
const isNeeded = (id) => ofAgeRating(id) && AGE_RATING_NEEDED.some((key) => key === questionOf$1(id).key);
function questionsAsked(questionIds) {
    return questionIds.some(isNeeded) ? questionIds.filter((id) => !ofAgeRating(id) || isNeeded(id)) : questionIds;
}
const atLeast = (have, need) => have && /\d/.test(have) ? compareVersions(have, need) >= 0 : void 0;
function evaluateCheck(check, subject) {
    const facts = subject.build?.facts;
    const known = (met, found) => met === void 0 ? void 0 : { applies: true, met, ...met ? {} : { found: found() } };
    switch (check.type) {
        case "ios-sdk-at-least":
            return known(atLeast(facts?.sdkVersion, check.version), () => `was built with the iOS ${facts.sdkVersion} SDK`);
        case "ios-min-os-at-least":
            return known(atLeast(facts?.minOsVersion, check.version), () => `runs on iOS ${facts.minOsVersion} and later`);
        case "android-target-sdk-at-least":
            return facts?.notPhone ? void 0 : known(facts?.targetSdk === void 0 ? void 0 : facts.targetSdk >= check.level, () => `targets API level ${facts.targetSdk}`);
        case "android-16kb-pages":
            return sixteenKb(facts);
        case "android-permission-not-used": {
            if (!facts?.permissions)
                return void 0;
            const asked = new Set(facts.permissions.map(permissionName));
            const used = check.permissions.map(permissionName).filter((p) => asked.has(p));
            return used.length ? { applies: true, met: false, reason: `Asks for ${used.join(", ")}`, found: `asks for ${used.join(" and ")}`, toCheck: `Check how ${used.join(" and ")} is used` } : { applies: false };
        }
        case "answers-in-store":
            return answersInStore(check.questionIds, subject);
        case "play-vitals-below": {
            const rate = check.metric === "crash" ? subject.vitals?.crashRate : subject.vitals?.anrRate;
            const reason = `${VITALS_METRIC_LABEL[check.metric]} ${rate}%`;
            return rate === void 0 ? void 0 : { applies: true, met: rate < check.percent, reason, ...rate < check.percent ? {} : { found: `shows a ${reason.replace("User", "user").replace(/ (\S+%)$/, " of $1")}` } };
        }
    }
}
const PAGES_FROM_API = 35;
function sixteenKb(facts) {
    const libs = facts?.nativeLibs;
    if (libs?.count === 0 || facts?.targetSdk !== void 0 && facts.targetSdk < PAGES_FROM_API)
        return { applies: false };
    if (!libs)
        return void 0;
    const n = libs.unaligned.length;
    const relro = libs.relro?.length ?? 0;
    const note = relro ? { note: { title: `${relro} ${relro === 1 ? "library" : "libraries"} to rebuild for 16 KB pages`, found: `has ${relro} ${relro === 1 ? "library whose RELRO segment isn\u2019t" : "libraries whose RELRO segments aren\u2019t"} aligned to 16 KB`, advice: "Google advises it beside the requirement. Rebuild with NDK r28 or later." } } : {};
    if (!n && !libs.zipUnder16k)
        return { applies: true, met: true, reason: "Has native libraries", ...note };
    if (facts?.targetSdk === void 0)
        return void 0;
    return { applies: true, met: false, reason: "Has native libraries", found: n ? `has ${n} ${n === 1 ? "library" : "libraries"} without 16 KB support` : "packs its libraries without 16 KB alignment" };
}
function storeAnswer(questionId, subject) {
    const sheet = questionOf$1(questionId)?.sheet;
    const sent = subject.deliveries.find((d) => d.appId === subject.appId && d.sheet === sheet && d.answers);
    const page = sheet === "age-rating" && subject.page?.ageRating && Object.keys(subject.page.ageRating).length && subject.page.readAt >= (sent?.at ?? "") ? subject.page.ageRating : void 0;
    const value = (page ? ageRatingAnswersFrom(page) : sent?.answers ?? []).find((a) => a.questionId === questionId)?.value;
    const answered = page ? ageRatingAnswered(page, questionId) : sent ? !!value?.trim() : void 0;
    return { ...answered === void 0 ? {} : { answered }, ...value === void 0 ? {} : { value } };
}
function answersInStore(questionIds, subject) {
    const missing = [];
    let unknown = false;
    for (const id of questionsAsked(questionIds)) {
        const q = questionOf$1(id);
        const valueOf = (questionId) => storeAnswer(questionId, subject).value;
        if (q?.when && !isAsked(q, valueOf)) {
            unknown ||= !valueOf(q.when.questionId);
            continue;
        }
        const { answered } = storeAnswer(id, subject);
        if (answered === void 0)
            unknown = true;
        else if (!answered)
            missing.push(q.text);
    }
    if (missing.length)
        return { applies: true, met: false, found: `has no answer to ${missing.length === 1 ? `\u201C${missing[0]}\u201D` : `${missing.length} questions, \u201C${missing[0]}\u201D among them`}` };
    return unknown ? void 0 : { applies: true, met: true };
}
const VERSION = /^\d{1,3}(\.\d{1,3}){0,2}$/;
const PERMISSION = /^[A-Za-z][\w.]*$/;
function deadlineCheckProblem(check, platform, store) {
    const info = deadlineCheckInfo(check.type);
    if (!info)
        return "Pick a check.";
    if (info.platform && info.platform !== platform)
        return `This check is for ${PLATFORM_LABEL[info.platform]} apps.`;
    switch (check.type) {
        case "ios-sdk-at-least":
        case "ios-min-os-at-least":
            return VERSION.test(check.version ?? "") ? null : "Enter a version, for example 26 or 26.2.";
        case "android-target-sdk-at-least":
            return Number.isInteger(check.level) && check.level >= 1 && check.level <= 99 ? null : "Enter an API level, for example 36.";
        case "android-16kb-pages":
            return null;
        case "android-permission-not-used":
            if (!check.permissions?.length)
                return "Enter at least one permission, for example READ_CALL_LOG.";
            return check.permissions.every((p) => PERMISSION.test(p.trim())) ? null : "Enter permission names only, for example READ_CALL_LOG.";
        case "play-vitals-below":
            if (check.metric !== "crash" && check.metric !== "anr")
                return "Pick the crash rate or the ANR rate.";
            return Number.isFinite(check.percent) && check.percent > 0 && check.percent < 100 ? null : "Enter a percent, for example 1.09.";
        case "answers-in-store": {
            if (!check.questionIds?.length)
                return "Pick at least one question.";
            return check.questionIds.every((id) => questionOf$1(id)?.store === store) ? null : `Pick questions the ${store === "apple" ? "App Store" : "Play Store"} asks.`;
        }
    }
}
const REQUIREMENT_AHEAD_DAYS = 90;
const deadlineInForce = (date, today) => date.slice(0, 10) <= today.slice(0, 10);
const CATEGORY_LABEL = (id) => [...APPLE_CATEGORIES, ...GOOGLE_CATEGORIES].find((c) => c.id === id)?.label ?? id;
const questionOf = (id) => COMPLIANCE_QUESTIONS.find((q) => q.id === id);
const optionLabel = (questionId, value) => questionOf(questionId)?.options?.find((o) => o.value === value)?.label ?? value;
function conditionText(c) {
    if (c.kind === "account")
        return c.accountKind === "individual" ? "Store account: personal" : "Store account: organization";
    if (c.kind === "category")
        return `Category: ${c.categories.map(CATEGORY_LABEL).join(" or ")}`;
    const q = questionOf(c.questionId);
    const where = q ? `${SHEET_NAME[q.sheet]}: ${q.text}` : c.questionId;
    return `${where} is ${c.values.map((v) => optionLabel(c.questionId, v)).join(" or ")}`;
}
const CAPTURE_MAX_BYTES = 25 * 1024 * 1024;
({
    screenshot: { exact: Object.values(SCREENSHOT_SIZES).map(({ width, height }) => [width, height]) }
});
const BUILD_READ_ERRORS = {
    "not-a-zip": {
        meaning: "The file isn't a ZIP archive, so it isn't an IPA or an AAB.",
        fix: "Upload the .ipa Xcode exports or the .aab `./gradlew bundleRelease` writes, not an .app folder or an .xcarchive."
    },
    "zip64-invalid": {
        meaning: "The archive's ZIP64 records are missing or point outside the file.",
        fix: "Export the build again: the file was damaged or cut short."
    },
    "too-many-entries": {
        meaning: "The archive lists more files than an app build has.",
        fix: "Check that the file is the exported build and not a folder of builds zipped together."
    },
    "entry-too-large": {
        meaning: "Info.plist or the manifest is far larger than an app ever has.",
        fix: "Export the build again with Xcode or Gradle."
    },
    "entry-corrupt": {
        meaning: "Info.plist or the manifest doesn't unpack to what the archive says.",
        fix: "Upload the file again: it was damaged on the way."
    },
    "unsupported-compression": {
        meaning: "The archive is encrypted or uses a compression method the stores don't take.",
        fix: "Let Xcode or Gradle write the archive; don't zip it again with other tools."
    },
    "path-invalid": {
        meaning: "A file in the archive has an absolute path or climbs out with \"../\".",
        fix: "Let Xcode or Gradle write the archive; don't zip it again with other tools."
    },
    "no-info-plist": {
        meaning: "There is no Payload/<App>.app/Info.plist, so this isn't an iOS app archive.",
        fix: "Upload the .ipa Xcode exports (Distribute App) or `xcodebuild -exportArchive` writes."
    },
    "plist-invalid": {
        meaning: "The app's Info.plist can't be read, or lacks the bundle ID, version or build number.",
        fix: "Set CFBundleIdentifier, CFBundleShortVersionString and CFBundleVersion on the app target and build again."
    },
    "no-manifest": {
        meaning: "There is no base/manifest/AndroidManifest.xml, so this isn't an Android App Bundle. An APK isn't one.",
        fix: "Upload the .aab `./gradlew bundleRelease` writes."
    },
    "manifest-invalid": {
        meaning: "The bundle's manifest can't be read, or lacks the package, versionCode or versionName.",
        fix: "Set applicationId, versionCode and versionName in the app module's Gradle file and build again."
    },
    "read-failed": {
        meaning: "The file couldn't be read to the end.",
        fix: "Upload the file again."
    }
};
const MIB = 1024 ** 2;
const UPLOAD_PART_BYTES = 32 * MIB;
const MULTIPART_FROM_BYTES = 64 * MIB;
const MAX_PENDING_UPLOADS = 200;
const MAX_PENDING_PARTS_BUILDS = 20;
const MAX_PENDING_PARTS_BYTES = 64 * 1024 ** 3;
const partCount = (fileSize, partSize) => Math.max(1, Math.ceil(fileSize / partSize));
function partLength(fileSize, partSize, n) {
    const count = partCount(fileSize, partSize);
    return n < count ? partSize : fileSize - partSize * (count - 1);
}
const UPLOAD_TOKEN_PREFIX = "amu_";
const READ_TOKEN_PREFIX = "amr_";
const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BODY_LENGTH = 30;
const CHECKSUM_LENGTH = 6;
const TOKEN_PATTERN = new RegExp(`^(?:${UPLOAD_TOKEN_PREFIX}|${READ_TOKEN_PREFIX})[0-9A-Za-z]{${BODY_LENGTH + CHECKSUM_LENGTH}}$`);
const CRC_TABLE = (() => {
    const table = [];
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++)
            c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
        table.push(c >>> 0);
    }
    return table;
})();
function crc32(text) {
    let c = 4294967295;
    for (let i = 0; i < text.length; i++)
        c = CRC_TABLE[(c ^ text.charCodeAt(i)) & 255] ^ c >>> 8;
    return (c ^ 4294967295) >>> 0;
}
function base62(value, length) {
    let out = "";
    for (let i = 0; i < length; i++) {
        out = BASE62[value % 62] + out;
        value = Math.floor(value / 62);
    }
    return out;
}
function uploadTokenFormatProblem(value) {
    if (!value)
        return "token-missing";
    if (!TOKEN_PATTERN.test(value))
        return "token-malformed";
    const body = value.slice(UPLOAD_TOKEN_PREFIX.length, UPLOAD_TOKEN_PREFIX.length + BODY_LENGTH);
    return value.slice(-CHECKSUM_LENGTH) === base62(crc32(body), CHECKSUM_LENGTH) ? null : "token-malformed";
}
const UPLOAD_ERRORS = {
    "token-missing": { status: 401, meaning: "The request has no upload token.", fix: "Send it as `Authorization: Bearer amu_\u2026`, from a CI secret." },
    "token-malformed": { status: 401, meaning: "That isn't an App Muster upload token: it was cut or mistyped.", fix: "Copy the whole token into the CI secret again, or create a new one." },
    "token-unknown": { status: 401, meaning: "No workspace has this token.", fix: "Create a token in Integrations \u203A Upload tokens and put it in the CI secret." },
    "token-revoked": { status: 401, meaning: "The token was revoked.", fix: "Create a new token and put it in the CI secret." },
    "token-expired": { status: 401, meaning: "The token expired.", fix: "Create a new token and put it in the CI secret." },
    "wrong-token": { status: 403, meaning: "The token isn't for this call: an upload token uploads builds, and a read token reads where your apps stand.", fix: "Create an upload token in Integrations \u203A Upload tokens, or a read token in Integrations \u203A API." },
    "workspace-suspended": { status: 403, meaning: "The workspace is suspended, so its tokens upload nothing.", fix: "Contact support." },
    "bad-request": { status: 400, meaning: "The request isn't what the API takes.", fix: "Check the call against the API description (/api/v1/openapi.json)." },
    "too-large": { status: 413, meaning: "The file is over the most an upload takes: 4.995 GiB in one PUT, 16 GiB in parts.", fix: "Leave debug symbols and unused assets out of the build, or send it with the CLI, which sends large files in parts." },
    "oidc-invalid": { status: 401, meaning: "The CI's OpenID Connect token isn't valid: its signature, issuer, audience or expiry.", fix: "Ask the CI for a token with the audience app-muster, in the same job, just before the upload." },
    "oidc-refused": { status: 403, meaning: "The CI run can't upload without a token: the repository, its branch or the workflow isn't one that may.", fix: "Upload from the default branch, a protected branch or a tag of a repository connected to App Muster, with uploads without a token on." },
    "app-not-allowed": { status: 403, meaning: "This credential is only for the apps of its repository, and this one isn't, or the build didn't say which it is.", fix: "Declare the bundleId of an app whose code is in the repository (Repositories ties a brand to its app), or upload with an upload token." },
    "not-your-upload": { status: 403, meaning: "Another token or CI run started this upload.", fix: "Declare the build again: it starts its own." },
    "upload-expired": { status: 410, meaning: "The upload ran out of time (24 hours).", fix: "Declare the build again." },
    "part-mismatch": { status: 422, meaning: "The part's bytes aren't the SHA-256 declared for it: it changed on the way.", fix: "Send the part again." },
    "part-too-large": { status: 413, meaning: "The part isn't the length its number has.", fix: "Send each part at the declared part size, the last one with what is left." },
    "two-factor-required": { status: 403, meaning: "The token's person has no two-factor authentication, which the workspace asks of them.", fix: "Turn on two-factor authentication in App Muster, then try again." },
    "too-many-uploads": { status: 409, meaning: `The workspace has as many builds waiting for their files as it may: ${MAX_PENDING_UPLOADS} in all, ${MAX_PENDING_PARTS_BUILDS} of them in parts (${MAX_PENDING_PARTS_BYTES / 1024 ** 3} GiB).`, fix: "Finish or abort those uploads, or wait for them to expire (24 hours)." },
    "storage-full": { status: 409, meaning: "The workspace keeps as many builds held or waiting for their files as its plan takes.", fix: "Send the builds held to the stores in a release, let some expire, or upgrade in Settings \u203A Plan & billing." },
    "rate-limited": { status: 429, meaning: "Too many tries from this address or account.", fix: "Wait the time in Retry-After, then try again." },
    "part-in-progress": { status: 429, meaning: "Another request is sending this part now.", fix: "Wait the time in Retry-After, then send the part again if the build still lists it as missing." },
    "parts-missing": { status: 422, meaning: "Not every part of the file was sent yet.", fix: "Send the parts the declare call lists as missing, then complete again." },
    "not-found": { status: 404, meaning: "There is no such upload or app in this workspace.", fix: "Use the id the declare call answered with, or the app\u2019s id from the list of apps, and a token of the same workspace." },
    "unknown-app": { status: 409, meaning: "No app in the workspace has this bundle ID or package name on this platform.", fix: "Add the app to App Muster, or check the bundle ID the build was made with." },
    "build-taken": { status: 409, meaning: "Another file was uploaded with this build number.", fix: "Raise the build number (CFBundleVersion or versionCode) and build again." },
    "not-above-live": { status: 409, meaning: "The version or build number isn't above the one live in the store, so the store can never take it.", fix: "Raise the version (iOS) or the version code (Android) above the live one and build again." },
    "not-uploaded": { status: 422, meaning: "The file wasn't uploaded to the URL, or the URL expired first.", fix: "PUT the file to the upload URL before calling complete; declare again for a new URL." },
    "size-mismatch": { status: 422, meaning: "The uploaded file isn't the size that was declared.", fix: "Declare the exact size of the file you upload." },
    "md5-mismatch": { status: 422, meaning: "The uploaded file's MD5 isn't the one that was declared: it changed on the way.", fix: "Upload the file again." },
    "identity-mismatch": { status: 422, meaning: "The file's bundle ID, version or build number isn't what was declared.", fix: "Declare what the build says, or build again with the right values." },
    "page-not-read": { status: 409, meaning: "App Muster hasn't read the store page of this app yet, so it doesn't know which languages the page has.", fix: "Open the app in App Muster, choose Read from the App Store or Read from Google Play on its Store listing tab, then upload again." },
    "no-icons": { status: 404, meaning: "The app has no icons for its project in App Muster yet.", fix: "Make the app\u2019s icon in App Muster, then try again." },
    "no-screenshots": { status: 422, meaning: "None of the files is a screenshot in a language of the app\u2019s store page.", fix: "Upload the folder Maestro or fastlane wrote, with the screenshots in a folder named after a language of the store page, such as en-US." },
    "none-taken": { status: 422, meaning: "None of the screenshots was taken: every one was left out, for the reasons the message counts.", fix: "Upload them in the number the store takes, in languages the store page has, its own language included." },
    "not-a-screenshot": { status: 422, meaning: "A file named as a PNG or JPEG isn't one.", fix: "Upload the files the tool wrote, unchanged." },
    "wrong-size": { status: 422, meaning: "A screenshot isn't a size its store takes.", fix: "Capture on a simulator App Store Connect lists in its screenshot specifications, or an Android phone or tablet screen of 320 to 3,840 px a side, no side more than 2.3 times the other." },
    "too-many-screenshots": { status: 422, meaning: "A size has more screenshots than its store takes: 10 for each App Store size, 8 for each Google Play one.", fix: "Take fewer screens in the flow, or delete the extra files before the upload." },
    "image-too-large": { status: 413, meaning: `A screenshot is over ${CAPTURE_MAX_BYTES / 1024 ** 2} MiB, the most one capture takes.`, fix: "Upload the PNG or JPEG the simulator or emulator wrote, at its own size." },
    "not-set-up": { status: 503, meaning: "Uploads aren't set up on this server.", fix: "Contact support." },
    "try-again": { status: 503, meaning: "Something failed on our side before the call finished. The upload is kept.", fix: "Call again in a minute." }
};
const MAX_BUILD_NAMES = 2000;
const MAX_BUILD_NAME = 300;
function fitContents(contents) {
    const parts = Object.entries(contents.parts).map(([part, names]) => [part, names.filter(Boolean)]).filter(([, names]) => names.length <= MAX_BUILD_NAMES && names.every((n) => n.length <= MAX_BUILD_NAME));
    return { ...contents, parts: Object.fromEntries(parts) };
}
const CHANGE_SECTIONS = ["other-app", "declare", "removed", "changed", "added", "libraries"];
const CHANGE_SECTION_TITLE = {
    "other-app": "Another app\u2019s Firebase config",
    declare: "To declare in Play Console",
    removed: "Gone",
    changed: "Changed",
    added: "New",
    libraries: "Libraries"
};
const changeSection = ({ look, part, change }) => look ?? (part === "libraries" ? "libraries" : change);
const bySection = (changes) => CHANGE_SECTIONS.flatMap((section) => {
    const mine = changes.filter((c) => changeSection(c) === section);
    return mine.length ? [{ section, changes: mine }] : [];
});
const PART_NAME = {
    permissions: "Permission",
    usage: "Asks to use",
    entitlements: "Capability",
    background: "Background mode",
    features: "Required feature",
    abis: "Processor",
    extensions: "Extension",
    "url-schemes": "URL scheme",
    libraries: "Library",
    "min-os": "Lowest version it runs on",
    firebase: "Firebase app"
};
function changeWords({ part, name, from, to, of }) {
    const values = from !== void 0 && to !== void 0 ? `${from} to ${to}` : to ?? from;
    const which = of ?? (part === "libraries" ? [name, values].filter(Boolean).join(" ") : part === "permissions" && name ? permissionName(name) : name ?? values);
    return { what: PART_NAME[part], ...which ? { which } : {} };
}
const PLAY_PERSONAL_TESTING_CUTOFF = "2023-11-13";
const READINESS_RESULT_LABEL = {
    pass: "Pass",
    fails: "Fails",
    "not-checked": "Not checked",
    "does-not-apply": "Doesn't apply",
    "may-apply": "May apply",
    "due-later": "Due later"
};
const buildPlatform = (build) => "identity" in build ? build.identity.platform : build.platform;
function publicDeadline(def) {
    const place = placeOf(def);
    return {
        id: def.id,
        store: def.store,
        platform: def.platform,
        title: def.title,
        date: def.date,
        summary: def.summary,
        ...def.url ? { url: def.url } : {},
        ...def.hurtsLiveApps ? { hurtsLiveApps: true } : {},
        appliesByDefault: def.appliesByDefault,
        ...def.appliesWhen?.length ? { appliesWhen: def.appliesWhen } : {},
        ...def.check ? { check: def.check } : {},
        ...def.client ? { client: def.client } : {},
        ...place ? { place } : {}
    };
}
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isStrings = (value) => Array.isArray(value) && value.every((v) => typeof v === "string");
const DAY = /^\d{4}-\d{2}-\d{2}$/;
function isCondition(c) {
    if (!isRecord(c))
        return false;
    if (c.kind === "account")
        return c.accountKind === "organization" || c.accountKind === "individual";
    if (c.kind === "category")
        return isStrings(c.categories);
    return c.kind === "answer" && typeof c.questionId === "string" && isStrings(c.values);
}
function isCheck(c, platform, store) {
    if (!isRecord(c) || typeof c.type !== "string")
        return false;
    const check = c;
    return !deadlineCheckInfo(check.type) || deadlineCheckProblem(check, platform, store) === null;
}
const isClientInstructions = (c) => isRecord(c) && typeof c.title === "string" && typeof c.why === "string" && isStrings(c.steps);
function isPublicDeadline(d) {
    if (!isRecord(d))
        return false;
    if (d.store !== "apple" && d.store !== "google")
        return false;
    if (d.platform !== "ios" && d.platform !== "android")
        return false;
    if (typeof d.id !== "string" || typeof d.title !== "string" || typeof d.summary !== "string" || typeof d.date !== "string" || !DAY.test(d.date))
        return false;
    if (d.url !== void 0 && typeof d.url !== "string")
        return false;
    if (d.hurtsLiveApps !== void 0 && d.hurtsLiveApps !== true)
        return false;
    if (typeof d.appliesByDefault !== "boolean")
        return false;
    if (d.appliesWhen !== void 0 && !(Array.isArray(d.appliesWhen) && d.appliesWhen.every(isCondition)))
        return false;
    if (d.client !== void 0 && !isClientInstructions(d.client))
        return false;
    return d.check === void 0 || isCheck(d.check, d.platform, d.store);
}
function publicDeadlinesFrom(body) {
    if (!isRecord(body) || !Array.isArray(body.deadlines))
        return null;
    return body.deadlines.every(isPublicDeadline) ? body.deadlines.map((d) => publicDeadline(d)) : null;
}
const READINESS_QUESTIONS = [
    { id: "needs-login", text: "Do people have to sign in to use the app?" },
    { id: "can-sign-up", text: "Can people create an account in the app?" },
    { id: "deletes-in-app", text: "Can they delete their account in the app?", after: "can-sign-up" },
    { id: "sells-digital", text: "Does the app sell digital goods or subscriptions?" },
    { id: "many-brands", text: "Do you publish the same code for more than one brand?" },
    { id: "new-personal-play", text: `Is the Google Play account a personal one made after ${formatDay(PLAY_PERSONAL_TESTING_CUTOFF)}?`, store: "google" }
];
const asked = (q, stores, answers) => (!q.store || stores.includes(q.store)) && (!q.after || answers[q.after] === "yes");
function askedQuestions(stores, answers) {
    return READINESS_QUESTIONS.filter((q) => asked(q, stores, answers));
}
const GUIDELINES = "https://developer.apple.com/app-store/review/guidelines/";
const PLAY_HELP = "https://support.google.com/googleplay/android-developer/answer/";
const READINESS_RISKS = [
    {
        id: "review-sign-in",
        title: "Reviewers need a way to sign in",
        rules: [
            { store: "apple", rule: "App Review 2.1", url: `${GUIDELINES}#app-completeness` },
            { store: "google", rule: "App access", url: `${PLAY_HELP}9859455` }
        ],
        fix: "Give a working review account in App Store Connect \u203A App Review Information and in Play Console \u203A App content \u203A App access."
    },
    {
        id: "account-deletion",
        title: "People who make an account can delete it in the app",
        rules: [
            { store: "apple", rule: "App Review 5.1.1(v)", url: "https://developer.apple.com/support/offering-account-deletion-in-your-app/" },
            { store: "google", rule: "Account deletion", url: `${PLAY_HELP}13327111` }
        ],
        fix: "Add Delete account to the app\u2019s settings, deleting the account and its data, not only signing out. Google Play also needs a web link that deletes it, given in Data safety."
    },
    {
        id: "digital-goods",
        title: "Digital goods go through the store\u2019s billing",
        rules: [
            { store: "apple", rule: "App Review 3.1.1", url: `${GUIDELINES}#in-app-purchase` },
            { store: "google", rule: "Payments policy", url: `${PLAY_HELP}9858738` }
        ],
        fix: "Sell digital content and subscriptions with in-app purchase on iOS and Google Play Billing on Android. Physical goods and services can use other payments."
    },
    {
        id: "template-brands",
        title: "Apps from one template can be rejected as spam",
        rules: [
            { store: "apple", rule: "App Review 4.3 and 4.2.6", url: `${GUIDELINES}#spam` },
            { store: "google", rule: "Spam policy", url: `${PLAY_HELP}9899034` }
        ],
        fix: "Publish each brand from its own developer account, with its own name, icon, screenshots and description."
    },
    {
        id: "play-closed-test",
        title: "New personal accounts run a closed test first",
        rules: [{ store: "google", rule: "Testing requirements", url: `${PLAY_HELP}14151465` }],
        fix: "Run a closed test with at least 12 testers for 14 days, then apply for production access in Play Console."
    }
];
const yesMayApply = (answer) => ({ result: answer === "no" ? "does-not-apply" : "may-apply" });
const RISK_OUTCOME = {
    "review-sign-in": (a) => yesMayApply(a["needs-login"]),
    "account-deletion": (a) => {
        if (a["can-sign-up"] !== "yes")
            return yesMayApply(a["can-sign-up"]);
        const deletes = a["deletes-in-app"];
        return { result: deletes === "yes" ? "pass" : deletes === "no" ? "fails" : "may-apply", ...deletes === "no" ? { severity: "crit" } : {} };
    },
    "digital-goods": (a) => yesMayApply(a["sells-digital"]),
    "template-brands": (a) => yesMayApply(a["many-brands"]),
    "play-closed-test": (a) => yesMayApply(a["new-personal-play"])
};
const STORE_ORDER = ["apple", "google"];
function deadlineOutcome(def, row, today) {
    if (def.platform !== row.platform)
        return { result: "does-not-apply" };
    const build = row.build;
    if (build && "problem" in build)
        return { result: "not-checked", why: build.problem };
    const readsBuild = checkReadsBuild(def.check);
    if (readsBuild && !build)
        return { result: "not-checked", why: "no-build" };
    const verdict = readsBuild && build && def.check ? evaluateCheck(def.check, { appId: build.name, build: { appId: build.name, at: today, source: "upload", facts: build.facts }, deliveries: [] }) : void 0;
    if (readsBuild && !verdict)
        return { result: "not-checked", why: "not-in-file" };
    const reason = verdict?.reason ? { reason: verdict.reason } : {};
    if (verdict && !verdict.applies)
        return { result: "does-not-apply", ...reason };
    if (verdict?.met)
        return { result: "pass", ...reason };
    const unsure = def.appliesWhen?.map(conditionText) ?? [];
    if (!verdict || verdict.toCheck || unsure.length || !refusesSubmissions(def))
        return { result: "may-apply", ...reason, ...unsure.length ? { unsure } : {} };
    if (deadlineInForce(def.date, today))
        return { result: "fails", date: def.date, severity: "crit", ...reason };
    return { result: "due-later", date: def.date, ...daysBetween(today, def.date) <= REQUIREMENT_AHEAD_DAYS ? { severity: "warn" } : {}, ...reason };
}
function readinessReport(input) {
    const fromBuilds = new Set(input.builds.map((b) => storeOf(buildPlatform(b))));
    const stores = STORE_ORDER.filter((s) => input.builds.length ? fromBuilds.has(s) : input.stores.includes(s));
    const deadlines = (input.deadlines ?? []).filter((d) => stores.includes(d.store)).sort((a, b) => a.date.localeCompare(b.date));
    const subjects = input.builds.length ? input.builds.map((build) => ({ build, platform: buildPlatform(build) })) : stores.map((store) => ({ platform: platformOf(store) }));
    const rows = subjects.map((row) => ({ ...row, outcomes: Object.fromEntries(deadlines.map((d) => [d.id, deadlineOutcome(d, row, input.today)])) }));
    const answers = Object.fromEntries(askedQuestions(stores, input.answers).map((q) => [q.id, input.answers[q.id]]));
    const risks = READINESS_RISKS.filter((risk) => risk.rules.some((r) => stores.includes(r.store))).map((risk) => ({
        risk: { ...risk, rules: risk.rules.filter((r) => stores.includes(r.store)) },
        outcome: RISK_OUTCOME[risk.id](answers)
    }));
    return { stores, calendar: input.deadlines ? "ok" : "unavailable", deadlines, rows, risks };
}
const READINESS_EXIT = {
    ok: 0,
    fails: 5,
    notChecked: 6
};
function readinessExitCode(report) {
    const outcomes = [...report.rows.flatMap((r) => Object.values(r.outcomes)), ...report.risks.map((r) => r.outcome)];
    if (outcomes.some((o) => o.result === "fails"))
        return READINESS_EXIT.fails;
    if (report.calendar === "unavailable" || outcomes.some((o) => o.result === "not-checked"))
        return READINESS_EXIT.notChecked;
    return READINESS_EXIT.ok;
}
const CI_OIDC_AUDIENCE = "app-muster";
const GITLAB_ID_TOKEN_VARIABLE = "APP_MUSTER_ID_TOKEN";
export { BUILD_READ_ERRORS, CHANGE_SECTION_TITLE, CI_OIDC_AUDIENCE, GITLAB_ID_TOKEN_VARIABLE, MULTIPART_FROM_BYTES, READINESS_EXIT, READINESS_QUESTIONS, READINESS_RESULT_LABEL, UPLOAD_ERRORS, UPLOAD_PART_BYTES, bySection, changeWords, fitContents, partLength, publicDeadlinesFrom, readinessExitCode, readinessReport, uploadTokenFormatProblem };

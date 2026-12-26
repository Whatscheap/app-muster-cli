// Generated: the rules the CLI shares with App Muster. Changes here are written over.
declare global {
    interface ReadableStream<R> {
        readonly locked: boolean;
    }
}
type Id = string;
type IsoDate = string;
type Store = "apple" | "google";
type Platform = "ios" | "android";
type Status = "ok" | "warn" | "crit" | "wait" | "none";
type RequirementPlace = "android-vitals";
type DeadlineCondition = {
    kind: "account";
    accountKind: "organization" | "individual";
} | {
    kind: "category";
    categories: string[];
} | {
    kind: "answer";
    questionId: Id;
    values: string[];
};
type DeadlineCheck = {
    type: "ios-sdk-at-least";
    version: string;
} | {
    type: "ios-min-os-at-least";
    version: string;
} | {
    type: "answers-in-store";
    questionIds: Id[];
} | {
    type: "android-target-sdk-at-least";
    level: number;
} | {
    type: "android-16kb-pages";
} | {
    type: "android-permission-not-used";
    permissions: string[];
} | {
    type: "play-vitals-below";
    metric: "crash" | "anr";
    percent: number;
};
interface DeadlineDefinition {
    id: Id;
    store: Store;
    title: string;
    date: IsoDate;
    summary: string;
    url?: string;
    quote?: string;
    hurtsLiveApps?: true;
    platform: Platform;
    appliesByDefault: boolean;
    appliesWhen?: DeadlineCondition[];
    check?: DeadlineCheck;
    place?: RequirementPlace;
    finding: {
        kind: "policy-deadline" | "compliance-question";
        title: string;
        label?: string;
        detail: string;
    };
    client?: ClientInstructions;
}
interface ClientInstructions {
    title: string;
    why: string;
    steps: string[];
}
interface BuildIdentity {
    platform: Platform;
    bundleId: string;
    version: string;
    build: string;
}
interface BuildFacts {
    sdkVersion?: string;
    minOsVersion?: string;
    targetSdk?: number;
    minSdk?: number;
    permissions?: string[];
    usage?: string[];
    notPhone?: true;
    nativeLibs?: {
        count: number;
        unaligned: string[];
        relro?: string[];
        zipUnder16k?: true;
    };
}
type BuildPart = "permissions" | "features" | "abis" | "usage" | "background" | "url-schemes" | "extensions" | "entitlements" | "libraries";
interface BuildContents {
    parts: Partial<Record<BuildPart, string[]>>;
    minOs?: string;
    firebase?: {
        appId: string;
        bundleId?: string;
    };
}
type BuildChangeLook = "other-app" | "declare";
interface BuildChange {
    part: BuildPart | "min-os" | "firebase";
    change: "added" | "removed" | "changed";
    name?: string;
    from?: string;
    to?: string;
    look?: BuildChangeLook;
    of?: string;
}
declare const BUILD_READ_ERRORS: {
    readonly "not-a-zip": {
        readonly meaning: "The file isn't a ZIP archive, so it isn't an IPA or an AAB.";
        readonly fix: "Upload the .ipa Xcode exports or the .aab `./gradlew bundleRelease` writes, not an .app folder or an .xcarchive.";
    };
    readonly "zip64-invalid": {
        readonly meaning: "The archive's ZIP64 records are missing or point outside the file.";
        readonly fix: "Export the build again: the file was damaged or cut short.";
    };
    readonly "too-many-entries": {
        readonly meaning: "The archive lists more files than an app build has.";
        readonly fix: "Check that the file is the exported build and not a folder of builds zipped together.";
    };
    readonly "entry-too-large": {
        readonly meaning: "Info.plist or the manifest is far larger than an app ever has.";
        readonly fix: "Export the build again with Xcode or Gradle.";
    };
    readonly "entry-corrupt": {
        readonly meaning: "Info.plist or the manifest doesn't unpack to what the archive says.";
        readonly fix: "Upload the file again: it was damaged on the way.";
    };
    readonly "unsupported-compression": {
        readonly meaning: "The archive is encrypted or uses a compression method the stores don't take.";
        readonly fix: "Let Xcode or Gradle write the archive; don't zip it again with other tools.";
    };
    readonly "path-invalid": {
        readonly meaning: "A file in the archive has an absolute path or climbs out with \"../\".";
        readonly fix: "Let Xcode or Gradle write the archive; don't zip it again with other tools.";
    };
    readonly "no-info-plist": {
        readonly meaning: "There is no Payload/<App>.app/Info.plist, so this isn't an iOS app archive.";
        readonly fix: "Upload the .ipa Xcode exports (Distribute App) or `xcodebuild -exportArchive` writes.";
    };
    readonly "plist-invalid": {
        readonly meaning: "The app's Info.plist can't be read, or lacks the bundle ID, version or build number.";
        readonly fix: "Set CFBundleIdentifier, CFBundleShortVersionString and CFBundleVersion on the app target and build again.";
    };
    readonly "no-manifest": {
        readonly meaning: "There is no base/manifest/AndroidManifest.xml, so this isn't an Android App Bundle. An APK isn't one.";
        readonly fix: "Upload the .aab `./gradlew bundleRelease` writes.";
    };
    readonly "manifest-invalid": {
        readonly meaning: "The bundle's manifest can't be read, or lacks the package, versionCode or versionName.";
        readonly fix: "Set applicationId, versionCode and versionName in the app module's Gradle file and build again.";
    };
    readonly "read-failed": {
        readonly meaning: "The file couldn't be read to the end.";
        readonly fix: "Upload the file again.";
    };
};
type BuildReadErrorCode = keyof typeof BUILD_READ_ERRORS;
declare function fitContents(contents: BuildContents): BuildContents;
declare const CHANGE_SECTIONS: readonly [
    "other-app",
    "declare",
    "removed",
    "changed",
    "added",
    "libraries"
];
type BuildChangeSection = (typeof CHANGE_SECTIONS)[number];
declare const CHANGE_SECTION_TITLE: Record<BuildChangeSection, string>;
type Placed = Pick<BuildChange, "look" | "part" | "change">;
declare const bySection: <T extends Placed>(changes: readonly T[]) => {
    section: BuildChangeSection;
    changes: T[];
}[];
declare function changeWords({ part, name, from, to, of }: BuildChange): {
    what: string;
    which?: string;
};
type ReadinessResult = "pass" | "fails" | "not-checked" | "does-not-apply" | "may-apply" | "due-later";
declare const READINESS_RESULT_LABEL: Record<ReadinessResult, string>;
type NotCheckedWhy = "unreadable" | "no-decompression" | "no-calendar" | "not-in-file" | "no-build";
interface ReadinessOutcome {
    result: ReadinessResult;
    why?: NotCheckedWhy;
    date?: IsoDate;
    severity?: Status;
    reason?: string;
    unsure?: string[];
}
type CheckedBuild = {
    name: string;
    identity: BuildIdentity;
    facts: BuildFacts;
} | {
    name: string;
    platform: Platform;
    problem: "unreadable" | "no-decompression";
    message?: string;
};
type PublicDeadline = Pick<DeadlineDefinition, "id" | "store" | "platform" | "title" | "date" | "summary" | "url" | "hurtsLiveApps" | "appliesByDefault" | "appliesWhen" | "check" | "client" | "place">;
declare function publicDeadlinesFrom(body: unknown): PublicDeadline[] | null;
type ReadinessQuestionId = "needs-login" | "can-sign-up" | "deletes-in-app" | "sells-digital" | "many-brands" | "new-personal-play";
type ReadinessAnswer = "yes" | "no" | "not-sure";
type ReadinessAnswers = Partial<Record<ReadinessQuestionId, ReadinessAnswer>>;
interface ReadinessQuestion {
    id: ReadinessQuestionId;
    text: string;
    store?: Store;
    after?: ReadinessQuestionId;
}
declare const READINESS_QUESTIONS: readonly ReadinessQuestion[];
type ReadinessRiskId = "review-sign-in" | "account-deletion" | "digital-goods" | "template-brands" | "play-closed-test";
interface ReadinessRisk {
    id: ReadinessRiskId;
    title: string;
    rules: {
        store: Store;
        rule: string;
        url: string;
    }[];
    fix: string;
}
interface ReadinessInput {
    builds: readonly CheckedBuild[];
    stores: readonly Store[];
    answers: ReadinessAnswers;
    deadlines: readonly PublicDeadline[] | null;
    today: IsoDate;
}
interface ReadinessRow {
    build?: CheckedBuild;
    platform: Platform;
    outcomes: Record<string, ReadinessOutcome>;
}
interface ReadinessReport {
    stores: Store[];
    calendar: "ok" | "unavailable";
    deadlines: PublicDeadline[];
    rows: ReadinessRow[];
    risks: {
        risk: ReadinessRisk;
        outcome: ReadinessOutcome;
    }[];
}
declare function readinessReport(input: ReadinessInput): ReadinessReport;
declare const READINESS_EXIT: {
    readonly ok: 0;
    readonly fails: 5;
    readonly notChecked: 6;
};
type ReadinessExitCode = (typeof READINESS_EXIT)[keyof typeof READINESS_EXIT];
declare function readinessExitCode(report: ReadinessReport): ReadinessExitCode;
declare const UPLOAD_PART_BYTES: number;
declare const MULTIPART_FROM_BYTES: number;
declare function partLength(fileSize: number, partSize: number, n: number): number;
declare function uploadTokenFormatProblem(value: string | null | undefined): "token-missing" | "token-malformed" | null;
declare const UPLOAD_ERRORS: {
    readonly "token-missing": {
        readonly status: 401;
        readonly meaning: "The request has no upload token.";
        readonly fix: "Send it as `Authorization: Bearer amu_\u2026`, from a CI secret.";
    };
    readonly "token-malformed": {
        readonly status: 401;
        readonly meaning: "That isn't an App Muster upload token: it was cut or mistyped.";
        readonly fix: "Copy the whole token into the CI secret again, or create a new one.";
    };
    readonly "token-unknown": {
        readonly status: 401;
        readonly meaning: "No workspace has this token.";
        readonly fix: "Create a token in Integrations \u203A Upload tokens and put it in the CI secret.";
    };
    readonly "token-revoked": {
        readonly status: 401;
        readonly meaning: "The token was revoked.";
        readonly fix: "Create a new token and put it in the CI secret.";
    };
    readonly "token-expired": {
        readonly status: 401;
        readonly meaning: "The token expired.";
        readonly fix: "Create a new token and put it in the CI secret.";
    };
    readonly "wrong-token": {
        readonly status: 403;
        readonly meaning: "The token isn't for this call: an upload token uploads builds, and a read token reads where your apps stand.";
        readonly fix: "Create an upload token in Integrations \u203A Upload tokens, or a read token in Integrations \u203A API.";
    };
    readonly "workspace-suspended": {
        readonly status: 403;
        readonly meaning: "The workspace is suspended, so its tokens upload nothing.";
        readonly fix: "Contact support.";
    };
    readonly "bad-request": {
        readonly status: 400;
        readonly meaning: "The request isn't what the API takes.";
        readonly fix: "Check the call against the API description (/api/v1/openapi.json).";
    };
    readonly "too-large": {
        readonly status: 413;
        readonly meaning: "The file is over the most an upload takes: 4.995 GiB in one PUT, 16 GiB in parts.";
        readonly fix: "Leave debug symbols and unused assets out of the build, or send it with the CLI, which sends large files in parts.";
    };
    readonly "oidc-invalid": {
        readonly status: 401;
        readonly meaning: "The CI's OpenID Connect token isn't valid: its signature, issuer, audience or expiry.";
        readonly fix: "Ask the CI for a token with the audience app-muster, in the same job, just before the upload.";
    };
    readonly "oidc-refused": {
        readonly status: 403;
        readonly meaning: "The CI run can't upload without a token: the repository, its branch or the workflow isn't one that may.";
        readonly fix: "Upload from the default branch, a protected branch or a tag of a repository connected to App Muster, with uploads without a token on.";
    };
    readonly "app-not-allowed": {
        readonly status: 403;
        readonly meaning: "This credential is only for the apps of its repository, and this one isn't, or the build didn't say which it is.";
        readonly fix: "Declare the bundleId of an app whose code is in the repository (Repositories ties a brand to its app), or upload with an upload token.";
    };
    readonly "not-your-upload": {
        readonly status: 403;
        readonly meaning: "Another token or CI run started this upload.";
        readonly fix: "Declare the build again: it starts its own.";
    };
    readonly "upload-expired": {
        readonly status: 410;
        readonly meaning: "The upload ran out of time (24 hours).";
        readonly fix: "Declare the build again.";
    };
    readonly "part-mismatch": {
        readonly status: 422;
        readonly meaning: "The part's bytes aren't the SHA-256 declared for it: it changed on the way.";
        readonly fix: "Send the part again.";
    };
    readonly "part-too-large": {
        readonly status: 413;
        readonly meaning: "The part isn't the length its number has.";
        readonly fix: "Send each part at the declared part size, the last one with what is left.";
    };
    readonly "two-factor-required": {
        readonly status: 403;
        readonly meaning: "The token's person has no two-factor authentication, which the workspace asks of them.";
        readonly fix: "Turn on two-factor authentication in App Muster, then try again.";
    };
    readonly "too-many-uploads": {
        readonly status: 409;
        readonly meaning: "The workspace has as many builds waiting for their files as it may: 200 in all, 20 of them in parts (64 GiB).";
        readonly fix: "Finish or abort those uploads, or wait for them to expire (24 hours).";
    };
    readonly "storage-full": {
        readonly status: 409;
        readonly meaning: "The workspace keeps as many builds held or waiting for their files as its plan takes.";
        readonly fix: "Send the builds held to the stores in a release, let some expire, or upgrade in Settings \u203A Plan & billing.";
    };
    readonly "rate-limited": {
        readonly status: 429;
        readonly meaning: "Too many tries from this address or account.";
        readonly fix: "Wait the time in Retry-After, then try again.";
    };
    readonly "part-in-progress": {
        readonly status: 429;
        readonly meaning: "Another request is sending this part now.";
        readonly fix: "Wait the time in Retry-After, then send the part again if the build still lists it as missing.";
    };
    readonly "parts-missing": {
        readonly status: 422;
        readonly meaning: "Not every part of the file was sent yet.";
        readonly fix: "Send the parts the declare call lists as missing, then complete again.";
    };
    readonly "not-found": {
        readonly status: 404;
        readonly meaning: "There is no such upload or app in this workspace.";
        readonly fix: "Use the id the declare call answered with, or the app\u2019s id from the list of apps, and a token of the same workspace.";
    };
    readonly "unknown-app": {
        readonly status: 409;
        readonly meaning: "No app in the workspace has this bundle ID or package name on this platform.";
        readonly fix: "Add the app to App Muster, or check the bundle ID the build was made with.";
    };
    readonly "build-taken": {
        readonly status: 409;
        readonly meaning: "Another file was uploaded with this build number.";
        readonly fix: "Raise the build number (CFBundleVersion or versionCode) and build again.";
    };
    readonly "not-above-live": {
        readonly status: 409;
        readonly meaning: "The version or build number isn't above the one live in the store, so the store can never take it.";
        readonly fix: "Raise the version (iOS) or the version code (Android) above the live one and build again.";
    };
    readonly "not-uploaded": {
        readonly status: 422;
        readonly meaning: "The file wasn't uploaded to the URL, or the URL expired first.";
        readonly fix: "PUT the file to the upload URL before calling complete; declare again for a new URL.";
    };
    readonly "size-mismatch": {
        readonly status: 422;
        readonly meaning: "The uploaded file isn't the size that was declared.";
        readonly fix: "Declare the exact size of the file you upload.";
    };
    readonly "md5-mismatch": {
        readonly status: 422;
        readonly meaning: "The uploaded file's MD5 isn't the one that was declared: it changed on the way.";
        readonly fix: "Upload the file again.";
    };
    readonly "identity-mismatch": {
        readonly status: 422;
        readonly meaning: "The file's bundle ID, version or build number isn't what was declared.";
        readonly fix: "Declare what the build says, or build again with the right values.";
    };
    readonly "page-not-read": {
        readonly status: 409;
        readonly meaning: "App Muster hasn't read the store page of this app yet, so it doesn't know which languages the page has.";
        readonly fix: "Open the app in App Muster, choose Read from the App Store or Read from Google Play on its Store listing tab, then upload again.";
    };
    readonly "no-icons": {
        readonly status: 404;
        readonly meaning: "The app has no icons for its project in App Muster yet.";
        readonly fix: "Make the app\u2019s icon in App Muster, then try again.";
    };
    readonly "no-screenshots": {
        readonly status: 422;
        readonly meaning: "None of the files is a screenshot in a language of the app\u2019s store page.";
        readonly fix: "Upload the folder Maestro or fastlane wrote, with the screenshots in a folder named after a language of the store page, such as en-US.";
    };
    readonly "none-taken": {
        readonly status: 422;
        readonly meaning: "None of the screenshots was taken: every one was left out, for the reasons the message counts.";
        readonly fix: "Upload them in the number the store takes, in languages the store page has, its own language included.";
    };
    readonly "not-a-screenshot": {
        readonly status: 422;
        readonly meaning: "A file named as a PNG or JPEG isn't one.";
        readonly fix: "Upload the files the tool wrote, unchanged.";
    };
    readonly "wrong-size": {
        readonly status: 422;
        readonly meaning: "A screenshot isn't a size its store takes.";
        readonly fix: "Capture on a simulator App Store Connect lists in its screenshot specifications, or an Android phone or tablet screen of 320 to 3,840 px a side, no side more than 2.3 times the other.";
    };
    readonly "too-many-screenshots": {
        readonly status: 422;
        readonly meaning: "A size has more screenshots than its store takes: 10 for each App Store size, 8 for each Google Play one.";
        readonly fix: "Take fewer screens in the flow, or delete the extra files before the upload.";
    };
    readonly "image-too-large": {
        readonly status: 413;
        readonly meaning: "A screenshot is over 25 MiB, the most one capture takes.";
        readonly fix: "Upload the PNG or JPEG the simulator or emulator wrote, at its own size.";
    };
    readonly "not-set-up": {
        readonly status: 503;
        readonly meaning: "Uploads aren't set up on this server.";
        readonly fix: "Contact support.";
    };
    readonly "try-again": {
        readonly status: 503;
        readonly meaning: "Something failed on our side before the call finished. The upload is kept.";
        readonly fix: "Call again in a minute.";
    };
};
declare const CI_OIDC_AUDIENCE = "app-muster";
declare const GITLAB_ID_TOKEN_VARIABLE = "APP_MUSTER_ID_TOKEN";
export { BUILD_READ_ERRORS, CHANGE_SECTION_TITLE, CI_OIDC_AUDIENCE, GITLAB_ID_TOKEN_VARIABLE, MULTIPART_FROM_BYTES, READINESS_EXIT, READINESS_QUESTIONS, READINESS_RESULT_LABEL, UPLOAD_ERRORS, UPLOAD_PART_BYTES, bySection, changeWords, fitContents, partLength, publicDeadlinesFrom, readinessExitCode, readinessReport, uploadTokenFormatProblem };
export type { BuildContents, BuildFacts, BuildIdentity, BuildReadErrorCode, CheckedBuild, Platform, PublicDeadline, ReadinessAnswer, ReadinessAnswers, ReadinessOutcome, ReadinessQuestionId, ReadinessReport };

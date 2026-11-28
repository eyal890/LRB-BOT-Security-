const test = require("node:test");
const assert = require("node:assert/strict");
const { detectViolation, SETTINGS: spamSettings } = require("../src/antiSpam");
const { isRaidThresholdReached, SETTINGS: raidSettings } = require("../src/antiRaid");
const { classifyRolePermissionChange } = require("../src/antiNuke");

function makeMessage(content, mentionCount = 0) {
    return {
        content,
        mentions: {
            users: { size: mentionCount },
            roles: { size: 0 },
            everyone: false
        }
    };
}

function runMessages(contents, mentionCount = 0) {
    const activity = { messages: [], violations: [] };
    let result = null;
    contents.forEach((content, index) => {
        result = detectViolation(makeMessage(content, mentionCount), activity, 1_000 + index * 100);
    });
    return result;
}

test("Anti-Spam: detects medium flood at configured threshold", () => {
    const result = runMessages(Array.from({ length: spamSettings.floodMediumCount }, (_, index) => "unique-" + index));
    assert.equal(result.severity, "MEDIUM");
});

test("Anti-Spam: detects high flood at configured threshold", () => {
    const result = runMessages(Array(spamSettings.floodHighCount).fill("message-unique"));
    assert.equal(result.severity, "HIGH");
});

test("Anti-Spam: detects repeated messages", () => {
    const result = runMessages(Array(spamSettings.duplicateMediumCount).fill("same message"));
    assert.ok(result.reasons.some(reason => reason.includes("הודעות כפולות")));
});

test("Anti-Spam: detects repeated link messages", () => {
    const result = runMessages(Array(spamSettings.linkMediumCount).fill("https://example.com"));
    assert.ok(result.reasons.some(reason => reason.includes("ספאם קישורים")));
});

test("Anti-Spam: detects excessive mentions", () => {
    const activity = { messages: [], violations: [] };
    const result = detectViolation(makeMessage("hello", spamSettings.mentionHighCount), activity, 1_000);
    assert.equal(result.severity, "HIGH");
});

test("Anti-Raid: does not activate below join threshold", () => {
    assert.equal(isRaidThresholdReached(raidSettings.raidJoinThreshold - 1), false);
});

test("Anti-Raid: activates at configured join threshold", () => {
    assert.equal(isRaidThresholdReached(raidSettings.raidJoinThreshold), true);
});


test("Anti-Nuke: ignores role permission changes that do not match an approved trigger", () => {
    const result = classifyRolePermissionChange({
        permissionsChanged: true, isEveryone: false, botHasRole: false,
        isTrustedRole: false, oldAdmin: true, newAdmin: false,
        trustedActor: false, actorHasRole: false
    });
    assert.equal(result, null);
});

test("Anti-Nuke: bans an untrusted actor who grants Administrator to a role", () => {
    const result = classifyRolePermissionChange({
        permissionsChanged: true, isEveryone: false, botHasRole: false,
        isTrustedRole: false, oldAdmin: false, newAdmin: true,
        trustedActor: false, actorHasRole: false
    });
    assert.deepEqual(result, { punishment: "Ban", reason: "untrusted-admin-grant-to-role" });
});

test("Anti-Nuke: allows a trusted actor to grant Administrator to another role", () => {
    const result = classifyRolePermissionChange({
        permissionsChanged: true, isEveryone: false, botHasRole: false,
        isTrustedRole: false, oldAdmin: false, newAdmin: true,
        trustedActor: true, actorHasRole: false
    });
    assert.equal(result, null);
});

test("Anti-Nuke: flags a trusted actor who grants Administrator to a role they hold", () => {
    const result = classifyRolePermissionChange({
        permissionsChanged: true, isEveryone: false, botHasRole: false,
        isTrustedRole: false, oldAdmin: false, newAdmin: true,
        trustedActor: true, actorHasRole: true
    });
    assert.deepEqual(result, { punishment: "Ban", reason: "trusted-self-admin" });
});

test("Anti-Nuke: protects @everyone, bot, and trusted roles from untrusted permission changes", () => {
    for (const key of ["isEveryone", "botHasRole", "isTrustedRole"]) {
        const input = {
            permissionsChanged: true, isEveryone: false, botHasRole: false,
            isTrustedRole: false, oldAdmin: false, newAdmin: false,
            trustedActor: false, actorHasRole: false
        };
        input[key] = true;
        assert.equal(classifyRolePermissionChange(input).punishment, "Ban");
    }
});

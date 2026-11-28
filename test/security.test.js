const test = require("node:test");
const assert = require("node:assert/strict");
const { detectViolation, SETTINGS: spamSettings } = require("../src/antiSpam");
const { isRaidThresholdReached, SETTINGS: raidSettings } = require("../src/antiRaid");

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

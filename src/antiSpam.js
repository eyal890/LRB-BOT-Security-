const { EmbedBuilder, PermissionsBitField } = require("discord.js");

// Conservative defaults. These can be moved to server settings later.
const SETTINGS = {
    floodWindowMs: 5_000,
    floodMediumCount: 6,
    floodHighCount: 9,
    duplicateWindowMs: 15_000,
    duplicateMediumCount: 3,
    duplicateHighCount: 5,
    linkWindowMs: 10_000,
    linkMediumCount: 3,
    linkHighCount: 5,
    mentionHighCount: 6,
    repeatWindowMs: 10 * 60_000,
    repeatMediumCountForTimeout: 3,
    timeoutMs: 2 * 60_000,
    cleanupWindowMs: 60_000
};

const userActivity = new Map();
const LINK_REGEX = /(?:https?:\/\/|www\.)[^\s<]+/gi;

function getKey(message) {
    return `${message.guild.id}:${message.author.id}`;
}

function getActivity(message) {
    const key = getKey(message);
    let activity = userActivity.get(key);

    if (!activity) {
        activity = { messages: [], violations: [] };
        userActivity.set(key, activity);
    }

    return activity;
}

function prune(items, cutoff) {
    while (items.length && items[0].time < cutoff) items.shift();
}

function getMentionCount(message) {
    return message.mentions.users.size
        + message.mentions.roles.size
        + (message.mentions.everyone ? 6 : 0);
}

function getLinkCount(content) {
    return (content.match(LINK_REGEX) || []).length;
}

function detectViolation(message, activity, now) {
    const content = message.content.trim().toLowerCase().replace(/\s+/g, " ");
    const links = getLinkCount(message.content);

    activity.messages.push({
        time: now,
        content,
        hasLink: links > 0
    });

    prune(activity.messages, now - Math.max(
        SETTINGS.floodWindowMs,
        SETTINGS.duplicateWindowMs,
        SETTINGS.linkWindowMs
    ));

    const floodCount = activity.messages.filter(
        item => item.time >= now - SETTINGS.floodWindowMs
    ).length;

    const duplicateCount = content
        ? activity.messages.filter(item =>
            item.content === content &&
            item.time >= now - SETTINGS.duplicateWindowMs
        ).length
        : 0;

    const linkMessageCount = activity.messages.filter(
        item => item.hasLink && item.time >= now - SETTINGS.linkWindowMs
    ).length;

    const mentionCount = getMentionCount(message);

    const signals = [];
    let high = false;

    if (floodCount >= SETTINGS.floodMediumCount) {
        signals.push(`הצפת הודעות: ${floodCount} בתוך 5 שניות`);
    }
    if (floodCount >= SETTINGS.floodHighCount) high = true;

    if (duplicateCount >= SETTINGS.duplicateMediumCount) {
        signals.push(`הודעות כפולות: ${duplicateCount} בתוך 15 שניות`);
    }
    if (duplicateCount >= SETTINGS.duplicateHighCount) high = true;

    if (linkMessageCount >= SETTINGS.linkMediumCount) {
        signals.push(`ספאם קישורים: ${linkMessageCount} הודעות עם קישור בתוך 10 שניות`);
    }
    if (linkMessageCount >= SETTINGS.linkHighCount) high = true;

    if (mentionCount >= SETTINGS.mentionHighCount) {
        signals.push(`הצפת תיוגים: ${mentionCount} תיוגים בהודעה אחת`);
        high = true;
    }

    if (!signals.length) return null;

    activity.violations.push({ time: now, high });
    prune(activity.violations, now - SETTINGS.repeatWindowMs);

    const repeatedMedium = activity.violations.filter(item => !item.high).length
        >= SETTINGS.repeatMediumCountForTimeout;

    return {
        severity: high || repeatedMedium ? "HIGH" : "MEDIUM",
        reasons: signals
    };
}

async function sendSecurityLog(message, violation, action) {
    const logChannelId = process.env.SECURITY_LOG_CHANNEL_ID;

    if (!logChannelId) {
        console.warn(
            `[Anti-Spam] ${violation.severity} | ${message.author.tag} | ${violation.reasons.join("; ")} | ${action}`
        );
        return;
    }

    try {
        const channel = await message.guild.channels.fetch(logChannelId);
        if (!channel || !channel.isTextBased()) {
            console.warn("[Anti-Spam] SECURITY_LOG_CHANNEL_ID is not a text channel.");
            return;
        }

        const embed = new EmbedBuilder()
            .setColor(violation.severity === "HIGH" ? 0xC0392B : 0xD4AC0D)
            .setTitle("🛡️ Anti-Spam – אירוע זוהה")
            .addFields(
                { name: "משתמש", value: `${message.author.tag} (\`${message.author.id}\`)`, inline: false },
                { name: "חומרה", value: violation.severity, inline: true },
                { name: "פעולה", value: action, inline: true },
                { name: "סיבות", value: violation.reasons.join("\n").slice(0, 1024), inline: false },
                { name: "ערוץ", value: `<#${message.channel.id}>`, inline: true }
            )
            .setTimestamp();

        await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    } catch (error) {
        console.error("[Anti-Spam] Could not send security log:", error.message);
    }
}

async function handleMessage(message) {
    if (!message.guild || message.author.bot || !message.member) return;

    // Do not moderate trusted server staff who have Manage Messages.
    if (message.member.permissions.has(PermissionsBitField.Flags.ManageMessages)) return;

    const now = Date.now();
    const activity = getActivity(message);
    const violation = detectViolation(message, activity, now);

    // Periodically discard inactive users to keep memory usage bounded.
    if (userActivity.size > 2_000) {
        for (const [key, value] of userActivity) {
            prune(value.messages, now - SETTINGS.cleanupWindowMs);
            prune(value.violations, now - SETTINGS.repeatWindowMs);
            if (!value.messages.length && !value.violations.length) userActivity.delete(key);
        }
    }

    if (!violation) return;

    let deleted = false;
    try {
        await message.delete();
        deleted = true;
    } catch (error) {
        console.warn("[Anti-Spam] Could not delete message:", error.message);
    }

    let action = deleted ? "ההודעה נמחקה" : "לא ניתן היה למחוק את ההודעה";

    try {
        await message.author.send(
            violation.severity === "HIGH"
                ? `🛡️ זוהתה פעילות ספאם חמורה בשרת **${message.guild.name}**. ההודעה הוסרה וננקטה פעולת הגבלה זמנית.`
                : `🛡️ זוהתה פעילות ספאם בשרת **${message.guild.name}**. ההודעה הוסרה. נא להימנע מהצפה, הודעות כפולות, תיוגים או קישורים חוזרים.`
        );
    } catch {
        // DMs may be disabled; moderation and logging continue.
    }

    if (violation.severity === "HIGH") {
        try {
            if (message.member.moderatable) {
                await message.member.timeout(
                    SETTINGS.timeoutMs,
                    "Anti-Spam: פעילות ספאם חמורה"
                );
                action += " + Timeout של 2 דקות";
            } else {
                action += " + לא ניתן לבצע Timeout (חסרות הרשאות או היררכיית תפקידים)";
            }
        } catch (error) {
            action += " + Timeout נכשל";
            console.error("[Anti-Spam] Timeout failed:", error.message);
        }
    } else {
        action += " + אזהרה פרטית";
    }

    await sendSecurityLog(message, violation, action);
}

module.exports = { handleMessage, detectViolation, SETTINGS };

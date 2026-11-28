const { EmbedBuilder, PermissionFlagsBits } = require("discord.js");

const SETTINGS = {
    joinWindowMs: 10_000,
    raidJoinThreshold: 8,
    protectionDurationMs: 10 * 60_000,
    protectedVerificationLevel: 3
};

const recentJoins = new Map();
const activeProtection = new Map();

async function sendRaidLog(guild, title, description, color = 0xC0392B, fields = []) {
    const channelId = process.env.SECURITY_LOG_CHANNEL_ID;

    if (!channelId) {
        console.warn(`[Anti-Raid] ${title} | ${description}`);
        return;
    }

    try {
        const channel = await guild.channels.fetch(channelId);
        if (!channel || !channel.isTextBased()) {
            console.warn("[Anti-Raid] SECURITY_LOG_CHANNEL_ID is not a text channel.");
            return;
        }

        const embed = new EmbedBuilder()
            .setColor(color)
            .setTitle(`🛡️ Anti-Raid – ${title}`)
            .setDescription(description)
            .addFields(fields)
            .setTimestamp();

        await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    } catch (error) {
        console.error("[Anti-Raid] Could not send security log:", error.message);
    }
}

async function restoreProtection(guildId, guild) {
    const state = activeProtection.get(guildId);
    if (!state) return;

    activeProtection.delete(guildId);

    try {
        // Restore only if the server is still at the level this system applied.
        // This avoids overwriting a newer manual administrator change.
        if (state.changedVerificationLevel &&
            guild.verificationLevel === SETTINGS.protectedVerificationLevel) {
            await guild.edit({
                verificationLevel: state.originalVerificationLevel,
                reason: "Anti-Raid: הסתיים מצב ההגנה הזמני"
            });
        }

        await sendRaidLog(
            guild,
            "מצב ההגנה הסתיים",
            "חלון ההגנה הזמני הסתיים. רמת האימות הקודמת הוחזרה רק אם לא בוצע שינוי ידני מאז.",
            0x2ECC71
        );
    } catch (error) {
        console.error("[Anti-Raid] Could not restore verification level:", error.message);
        await sendRaidLog(
            guild,
            "נדרשת בדיקת מנהל",
            "מצב ההגנה הסתיים, אך הבוט לא הצליח להחזיר את רמת האימות. יש לבדוק את הגדרות השרת ידנית.",
            0xE67E22
        );
    }
}

async function activateProtection(guild, joinCount, joinedMembers) {
    const guildId = guild.id;
    const alreadyActive = activeProtection.has(guildId);

    if (alreadyActive) {
        const state = activeProtection.get(guildId);
        clearTimeout(state.timer);
        state.timer = setTimeout(() => restoreProtection(guildId, guild), SETTINGS.protectionDurationMs);
        state.timer.unref?.();
        return;
    }

    const state = {
        originalVerificationLevel: guild.verificationLevel,
        changedVerificationLevel: false,
        timer: null
    };

    activeProtection.set(guildId, state);

    const botMember = guild.members.me;
    const canManageGuild = botMember?.permissions.has(PermissionFlagsBits.ManageGuild);

    if (canManageGuild && guild.verificationLevel < SETTINGS.protectedVerificationLevel) {
        try {
            await guild.edit({
                verificationLevel: SETTINGS.protectedVerificationLevel,
                reason: "Anti-Raid: זוהתה הצטרפות המונית של משתמשים"
            });
            state.changedVerificationLevel = true;
        } catch (error) {
            console.error("[Anti-Raid] Could not raise verification level:", error.message);
        }
    }

    state.timer = setTimeout(() => restoreProtection(guildId, guild), SETTINGS.protectionDurationMs);
    state.timer.unref?.();

    const memberList = joinedMembers
        .slice(-10)
        .map(member => `• ${member.user.tag} (${member.id})`)
        .join("\n");

    const fields = [
        { name: "מספר הצטרפויות בחלון הזיהוי", value: String(joinCount), inline: true },
        { name: "משך מצב ההגנה", value: "10 דקות מאז ההצטרפות החשודה האחרונה", inline: true },
        {
            name: "רמת אימות",
            value: state.changedVerificationLevel
                ? "הועלתה זמנית לרמה גבוהה"
                : canManageGuild
                    ? "לא שונתה (הרמה כבר גבוהה או שהעדכון נכשל)"
                    : "לא שונתה – חסרה הרשאת Manage Server",
            inline: false
        }
    ];

    if (memberList) {
        fields.push({ name: "מצטרפים אחרונים (עד 10)", value: memberList.slice(0, 1024), inline: false });
    }

    await sendRaidLog(
        guild,
        alreadyActive ? "גל הצטרפויות נוסף זוהה" : "גל הצטרפויות חשוד זוהה",
        "המערכת זיהתה קצב הצטרפות חריג והפעילה חלון הגנה זמני. לא בוצעו Kick או Ban אוטומטיים.",
        0xC0392B,
        fields
    );
}

function isRaidThresholdReached(joinCount) {
    return joinCount >= SETTINGS.raidJoinThreshold;
}

async function handleMemberJoin(member) {
    if (!member.guild) return;

    const guildId = member.guild.id;
    const now = Date.now();
    const joins = recentJoins.get(guildId) || [];

    joins.push({ time: now, member });
    while (joins.length && joins[0].time < now - SETTINGS.joinWindowMs) {
        joins.shift();
    }
    recentJoins.set(guildId, joins);

    if (isRaidThresholdReached(joins.length)) {
        await activateProtection(
            member.guild,
            joins.length,
            joins.map(entry => entry.member)
        );
    }
}

module.exports = { handleMemberJoin, isRaidThresholdReached, SETTINGS };

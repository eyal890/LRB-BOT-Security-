const fs = require("node:fs");
const path = require("node:path");
const { AuditLogEvent, EmbedBuilder, PermissionFlagsBits } = require("discord.js");

const DATA_DIR = path.join(__dirname, "..", "data");
const DATA_FILE = path.join(DATA_DIR, "antiNuke.json");
const SETTINGS = {
    auditLogMaxAgeMs: 12_000,
    auditLogRetries: 3,
    auditLogRetryDelayMs: 1_000,
    channelDeleteThreshold: 3,
    roleDeleteThreshold: 3,
    roleCreateThreshold: 5,
    burstWindowMs: 10_000
};

const recentActions = new Map();
const processedAuditEntries = new Set();

function loadData() {
    try {
        if (!fs.existsSync(DATA_FILE)) return { guilds: {} };
        const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
        return parsed && parsed.guilds ? parsed : { guilds: {} };
    } catch (error) {
        console.error("[Anti-Nuke] Could not read whitelist data:", error.message);
        return { guilds: {} };
    }
}

let data = loadData();

function saveData() {
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        const tempFile = DATA_FILE + ".tmp";
        fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), "utf8");
        fs.renameSync(tempFile, DATA_FILE);
        return true;
    } catch (error) {
        console.error("[Anti-Nuke] Could not save whitelist data:", error.message);
        return false;
    }
}

function getGuildConfig(guildId) {
    if (!data.guilds[guildId]) data.guilds[guildId] = { trustedRoleIds: [] };
    if (!Array.isArray(data.guilds[guildId].trustedRoleIds)) data.guilds[guildId].trustedRoleIds = [];
    return data.guilds[guildId];
}

function isOwner(member) {
    return Boolean(member && member.id === member.guild.ownerId);
}

function hasTrustedRole(member) {
    if (!member) return false;
    return getGuildConfig(member.guild.id).trustedRoleIds.some(id => member.roles.cache.has(id));
}

function isTrusted(member) {
    return isOwner(member) || hasTrustedRole(member);
}

async function sendLog(guild, title, description, fields = [], color = 0xC0392B) {
    const channelId = process.env.SECURITY_LOG_CHANNEL_ID;
    if (!channelId) {
        console.warn("[Anti-Nuke] " + title + ": " + description);
        return false;
    }
    try {
        let channel = await guild.channels.fetch(channelId).catch(() => null);
        if (!channel || !channel.isTextBased() || typeof channel.send !== "function") {
            channel = guild.systemChannel;
        }
        if (!channel || !channel.isTextBased() || typeof channel.send !== "function") {
            console.warn("[Anti-Nuke] Security log channel and fallback are unavailable.");
            return false;
        }
        const embed = new EmbedBuilder()
            .setColor(color)
            .setTitle("🛡️ Anti-Nuke – " + title)
            .setDescription(description)
            .addFields(fields)
            .setTimestamp();
        await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
        return true;
    } catch (error) {
        console.error("[Anti-Nuke] Could not send security log:", error.message);
        return false;
    }
}

async function banMember(member, reason) {
    try {
        if (!member || !member.bannable) return false;
        await member.ban({ reason: ("Anti-Nuke: " + reason).slice(0, 512) });
        return true;
    } catch (error) {
        console.error("[Anti-Nuke] Ban failed:", error.message);
        return false;
    }
}

async function kickMember(member, reason) {
    try {
        if (!member || !member.kickable) return false;
        await member.kick(("Anti-Nuke: " + reason).slice(0, 512));
        return true;
    } catch (error) {
        console.error("[Anti-Nuke] Kick failed:", error.message);
        return false;
    }
}

async function punishMember(guild, memberId, action, reason, executorId, allowTrusted = false) {
    let member;
    try {
        member = await guild.members.fetch(memberId);
    } catch {
        await sendLog(guild, "לא ניתן לבצע ענישה", "המשתמש " + memberId + " כבר אינו בשרת או שלא ניתן לטעון אותו.", [
            { name: "עונש מתוכנן", value: action },
            { name: "סיבה", value: reason.slice(0, 1024) },
            { name: "מבצע הפעולה", value: executorId ? "<@" + executorId + ">" : "לא זוהה" }
        ], 0xE67E22);
        return false;
    }

    if (isOwner(member)) {
        await sendLog(guild, "בעל השרת מוגן", "זוהתה פעולה חריגה, אך בעל השרת מוגן אוטומטית.", [
            { name: "פעולה", value: reason.slice(0, 1024) }
        ], 0xE67E22);
        return false;
    }

    if (!allowTrusted && isTrusted(member)) {
        await sendLog(guild, "משתמש מורשה – לא נענש", "המשתמש מוגן באמצעות רול מורשה.", [
            { name: "משתמש", value: member.user.tag + " (" + member.id + ")" },
            { name: "פעולה", value: reason.slice(0, 1024) }
        ], 0xD4AC0D);
        return false;
    }

    const success = action === "Ban"
        ? await banMember(member, reason)
        : await kickMember(member, reason);

    await sendLog(
        guild,
        success ? "ענישה בוצעה" : "ענישה נכשלה",
        success ? "בוצע " + action + " למשתמש." : "הבוט ניסה לבצע " + action + ", אך הפעולה נכשלה או אינה אפשרית.",
        [
            { name: "משתמש", value: member.user.tag + " (" + member.id + ")" },
            { name: "עונש", value: action, inline: true },
            { name: "סיבה", value: reason.slice(0, 1024) },
            { name: "מי ביצע את הפעולה", value: executorId ? "<@" + executorId + "> (" + executorId + ")" : "לא זוהה ביומן הביקורת" },
            { name: "תוצאה", value: success ? "הצליח" : "נכשל – נדרשת בדיקת מנהל", inline: true }
        ],
        success ? 0xC0392B : 0xE67E22
    );
    return success;
}

async function fetchAuditEntry(guild, type, targetId) {
    if (!guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog)) {
        await sendLog(guild, "חסרה הרשאה", "אין לבוט הרשאת View Audit Log. לא תבוצע ענישה אוטומטית כי זהות המבצע אינה מאומתת.");
        return null;
    }

    for (let attempt = 0; attempt < SETTINGS.auditLogRetries; attempt++) {
        try {
            const logs = await guild.fetchAuditLogs({ type, limit: 8 });
            const now = Date.now();
            const entry = logs.entries.find(item =>
                item.target?.id === targetId &&
                item.executor?.id &&
                now - item.createdTimestamp <= SETTINGS.auditLogMaxAgeMs &&
                !processedAuditEntries.has(item.id)
            );
            if (entry) {
                processedAuditEntries.add(entry.id);
                if (processedAuditEntries.size > 500) {
                    processedAuditEntries.delete(processedAuditEntries.values().next().value);
                }
                return entry;
            }
        } catch (error) {
            console.error("[Anti-Nuke] Audit log lookup failed:", error.message);
            break;
        }
        if (attempt < SETTINGS.auditLogRetries - 1) {
            await new Promise(resolve => setTimeout(resolve, SETTINGS.auditLogRetryDelayMs));
        }
    }

    await sendLog(guild, "לא זוהה מבצע", "הפעולה זוהתה, אך לא נמצאה רשומת Audit Log תואמת. לא בוצעה ענישה כדי למנוע פגיעה במשתמש הלא נכון.", [
        { name: "סוג פעולה", value: String(type), inline: true },
        { name: "יעד", value: targetId ? String(targetId) : "לא ידוע", inline: true }
    ], 0xE67E22);
    return null;
}

function recordBurst(guildId, actorId, actionType) {
    const key = guildId + ":" + actorId + ":" + actionType;
    const now = Date.now();
    const entries = (recentActions.get(key) || []).filter(time => now - time <= SETTINGS.burstWindowMs);
    entries.push(now);
    recentActions.set(key, entries);
    return entries.length;
}

async function handleBurst(guild, targetId, auditType, actionType, threshold, punishment, label) {
    const entry = await fetchAuditEntry(guild, auditType, targetId);
    if (!entry) return;
    const actor = await guild.members.fetch(entry.executor.id).catch(() => null);
    if (!actor || isTrusted(actor)) return;

    const count = recordBurst(guild.id, actor.id, actionType);
    if (count < threshold) return;
    recentActions.delete(guild.id + ":" + actor.id + ":" + actionType);
    await punishMember(guild, actor.id, punishment, label + ": " + count + " פעולות בתוך 10 שניות", actor.id);
}

async function handleChannelDelete(channel) {
    if (!channel.guild) return;
    const isLogChannel = channel.id === process.env.SECURITY_LOG_CHANNEL_ID;
    const entry = await fetchAuditEntry(channel.guild, AuditLogEvent.ChannelDelete, channel.id);
    if (!entry) return;
    const actor = await channel.guild.members.fetch(entry.executor.id).catch(() => null);
    if (!actor || isTrusted(actor)) return;

    if (isLogChannel) {
        await punishMember(channel.guild, actor.id, "Kick", "ניסיון למחוק את ערוץ עדכוני האבטחה", actor.id);
        return;
    }
    const count = recordBurst(channel.guild.id, actor.id, "channelDelete");
    if (count >= SETTINGS.channelDeleteThreshold) {
        recentActions.delete(channel.guild.id + ":" + actor.id + ":channelDelete");
        await punishMember(channel.guild, actor.id, "Ban", "מחיקת " + count + " ערוצים בתוך 10 שניות", actor.id);
    }
}

async function handleRoleDelete(role) {
    await handleBurst(role.guild, role.id, AuditLogEvent.RoleDelete, "roleDelete",
        SETTINGS.roleDeleteThreshold, "Kick", "מחיקת רולים");
}

async function handleRoleCreate(role) {
    await handleBurst(role.guild, role.id, AuditLogEvent.RoleCreate, "roleCreate",
        SETTINGS.roleCreateThreshold, "Ban", "יצירת רולים");
}

function classifyRolePermissionChange({
    permissionsChanged, isEveryone, botHasRole, isTrustedRole,
    oldAdmin, newAdmin, trustedActor, actorHasRole
}) {
    if (!permissionsChanged) return null;

    if (newAdmin && !oldAdmin && trustedActor && actorHasRole) {
        return { punishment: "Ban", reason: "trusted-self-admin" };
    }

    if ((isEveryone || botHasRole || isTrustedRole) && !trustedActor) {
        return {
            punishment: "Ban",
            reason: isEveryone ? "everyone-permissions" :
                botHasRole ? "bot-role-permissions" : "trusted-role-permissions"
        };
    }

    if (newAdmin && !oldAdmin && !trustedActor) {
        return { punishment: "Ban", reason: "untrusted-admin-grant-to-role" };
    }

    // Removing Administrator from a role is not an approved punishment trigger.
    // The approved member-removal case is handled separately in handleMemberUpdate.
    return null;
}

async function handleRoleUpdate(oldRole, newRole) {
    const permissionsChanged = !oldRole.permissions.equals(newRole.permissions);
    if (!permissionsChanged) return;

    const entry = await fetchAuditEntry(newRole.guild, AuditLogEvent.RoleUpdate, newRole.id);
    if (!entry) return;
    const actor = await newRole.guild.members.fetch(entry.executor.id).catch(() => null);
    if (!actor || isOwner(actor)) return;

    const decision = classifyRolePermissionChange({
        permissionsChanged,
        isEveryone: newRole.id === newRole.guild.id,
        botHasRole: newRole.members.has(newRole.guild.members.me?.id),
        isTrustedRole: getGuildConfig(newRole.guild.id).trustedRoleIds.includes(newRole.id),
        oldAdmin: oldRole.permissions.has(PermissionFlagsBits.Administrator),
        newAdmin: newRole.permissions.has(PermissionFlagsBits.Administrator),
        trustedActor: isTrusted(actor),
        actorHasRole: actor.roles.cache.has(newRole.id)
    });
    if (!decision) return;

    const reasons = {
        "trusted-self-admin": "משתמש עם רול מורשה ניסה להעניק Administrator לרול שהוא עצמו מחזיק",
        "everyone-permissions": "שינוי הרשאות של @everyone",
        "bot-role-permissions": "שינוי הרשאות של רול הבוט",
        "trusted-role-permissions": "שינוי הרשאות של רול מורשה",
        "untrusted-admin-grant-to-role": "משתמש לא מורשה העניק Administrator לרול. יש לבדוק את חברי הרול."
    };
    await punishMember(newRole.guild, actor.id, decision.punishment,
        reasons[decision.reason], actor.id, decision.reason === "trusted-self-admin");
}

async function handleMemberUpdate(oldMember, newMember) {
    const gainedAdmin = !oldMember.permissions.has(PermissionFlagsBits.Administrator)
        && newMember.permissions.has(PermissionFlagsBits.Administrator);
    const lostAdmin = oldMember.permissions.has(PermissionFlagsBits.Administrator)
        && !newMember.permissions.has(PermissionFlagsBits.Administrator);
    if (!gainedAdmin && !lostAdmin) return;

    const entry = await fetchAuditEntry(newMember.guild, AuditLogEvent.MemberRoleUpdate, newMember.id);
    if (!entry) return;
    const actor = await newMember.guild.members.fetch(entry.executor.id).catch(() => null);
    if (!actor || isOwner(actor)) return;

    if (gainedAdmin) {
        if (actor.id === newMember.id) {
            await punishMember(newMember.guild, actor.id, "Ban", "משתמש העניק לעצמו Administrator", actor.id, true);
            return;
        }
        if (!isTrusted(actor)) {
            await punishMember(newMember.guild, actor.id, "Ban", "משתמש לא מורשה העניק Administrator למשתמש אחר", actor.id);
            await punishMember(newMember.guild, newMember.id, "Ban", "קבלת Administrator ממשתמש לא מורשה", actor.id, true);
            return;
        }
    }

    if (lostAdmin && !isTrusted(actor) && (isOwner(newMember) || hasTrustedRole(newMember))) {
        await punishMember(newMember.guild, actor.id, "Kick",
            "משתמש לא מורשה הסיר Administrator ממנהל או ממשתמש בעל רול מורשה", actor.id);
    }
}

async function handleGuildBanAdd(ban) {
    if (ban.user.id !== ban.client.user.id) return;
    const entry = await fetchAuditEntry(ban.guild, AuditLogEvent.MemberBanAdd, ban.user.id);
    if (!entry) return;
    await punishMember(ban.guild, entry.executor.id, "Ban",
        "ניסיון להוציא את LRB BOT Security מהשרת באמצעות Ban", entry.executor.id, true);
}

async function handleMemberRemove(member) {
    if (member.id !== member.client.user.id) return;
    const entry = await fetchAuditEntry(member.guild, AuditLogEvent.MemberKick, member.id);
    if (!entry) return;
    await punishMember(member.guild, entry.executor.id, "Ban",
        "ניסיון להוציא את LRB BOT Security מהשרת באמצעות Kick", entry.executor.id, true);
}

async function handleChannelUpdate(oldChannel, newChannel) {
    if (newChannel.id !== process.env.SECURITY_LOG_CHANNEL_ID) return;
    const entry = await fetchAuditEntry(newChannel.guild, AuditLogEvent.ChannelUpdate, newChannel.id);
    if (!entry) return;
    const actor = await newChannel.guild.members.fetch(entry.executor.id).catch(() => null);
    if (!actor || isTrusted(actor)) return;
    await punishMember(newChannel.guild, actor.id, "Kick",
        "ניסיון לשנות את ערוץ עדכוני האבטחה", actor.id);
}

async function handleWhitelistCommand(message) {
    const content = message.content.trim();
    if (!content.toLowerCase().startsWith("*whitelist")) return false;

    if (!message.member.permissions.has(PermissionFlagsBits.ManageGuild) &&
        message.author.id !== message.guild.ownerId) {
        await message.reply("❌ רק מנהל שרת מורשה יכול לנהל את רשימת הרולים המורשים.");
        return true;
    }

    const parts = content.split(/\s+/);
    const action = (parts[1] || "").toLowerCase();
    const roleId = (parts[2] || "").replace(/[<@&>]/g, "");
    const config = getGuildConfig(message.guild.id);

    if (action === "add") {
        const role = message.guild.roles.cache.get(roleId);
        if (!role) {
            await message.reply("❌ לא מצאתי את הרול. שימוש: *whitelist add @Role");
            return true;
        }
        if (!config.trustedRoleIds.includes(role.id)) {
            config.trustedRoleIds.push(role.id);
            if (!saveData()) {
                config.trustedRoleIds = config.trustedRoleIds.filter(id => id !== role.id);
                await message.reply("❌ לא הצלחתי לשמור את הרול. נסה שוב.");
                return true;
            }
        }
        await message.reply("✅ הרול " + role.name + " נוסף לרשימת הרולים המורשים.");
        return true;
    }

    if (action === "remove") {
        const role = message.guild.roles.cache.get(roleId);
        if (!role || !config.trustedRoleIds.includes(role.id)) {
            await message.reply("❌ הרול לא נמצא ברשימת הרולים המורשים.");
            return true;
        }
        config.trustedRoleIds = config.trustedRoleIds.filter(id => id !== role.id);
        if (!saveData()) {
            config.trustedRoleIds.push(role.id);
            await message.reply("❌ לא הצלחתי לשמור את השינוי. נסה שוב.");
            return true;
        }
        await message.reply("✅ הרול " + role.name + " הוסר מרשימת הרולים המורשים.");
        return true;
    }

    if (action === "list") {
        const roles = config.trustedRoleIds.map(id => message.guild.roles.cache.get(id)).filter(Boolean);
        await message.reply(roles.length
            ? "🛡️ רולים מורשים:\n" + roles.map(role => "• " + role.name + " (" + role.id + ")").join("\n")
            : "📭 אין כרגע רולים מורשים.");
        return true;
    }

    await message.reply("שימוש:\n*whitelist add @Role\n*whitelist remove @Role\n*whitelist list");
    return true;
}

module.exports = {
    classifyRolePermissionChange,
    handleChannelDelete,
    handleChannelUpdate,
    handleRoleDelete,
    handleRoleCreate,
    handleRoleUpdate,
    handleMemberUpdate,
    handleGuildBanAdd,
    handleMemberRemove,
    handleWhitelistCommand
};

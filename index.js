require("dotenv").config();

const {
    Client,
    GatewayIntentBits,
    PermissionFlagsBits
} = require("discord.js");

const antiSpam = require("./src/antiSpam");
const antiRaid = require("./src/antiRaid");
const antiNuke = require("./src/antiNuke");

const token = process.env.DISCORD_TOKEN;

if (!token) {
    console.error("Missing DISCORD_TOKEN environment variable.");
    process.exit(1);
}

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildModeration
    ]
});

client.once("clientReady", () => {
    console.log(`LRB BOT Security is online as ${client.user.tag}`);
});

client.on("guildMemberAdd", async (member) => {
    try {
        await antiRaid.handleMemberJoin(member);
    } catch (error) {
        console.error("[Anti-Raid] Unexpected error:", error);
    }
});

client.on("channelDelete", async (channel) => {
    try {
        await antiNuke.handleChannelDelete(channel);
    } catch (error) {
        console.error("[Anti-Nuke] Channel delete handler failed:", error);
    }
});

client.on("channelUpdate", async (oldChannel, newChannel) => {
    try {
        await antiNuke.handleChannelUpdate(oldChannel, newChannel);
    } catch (error) {
        console.error("[Anti-Nuke] Channel update handler failed:", error);
    }
});

client.on("roleDelete", async (role) => {
    try {
        await antiNuke.handleRoleDelete(role);
    } catch (error) {
        console.error("[Anti-Nuke] Role delete handler failed:", error);
    }
});

client.on("roleCreate", async (role) => {
    try {
        await antiNuke.handleRoleCreate(role);
    } catch (error) {
        console.error("[Anti-Nuke] Role create handler failed:", error);
    }
});

client.on("roleUpdate", async (oldRole, newRole) => {
    try {
        await antiNuke.handleRoleUpdate(oldRole, newRole);
    } catch (error) {
        console.error("[Anti-Nuke] Role update handler failed:", error);
    }
});

client.on("guildMemberUpdate", async (oldMember, newMember) => {
    try {
        await antiNuke.handleMemberUpdate(oldMember, newMember);
    } catch (error) {
        console.error("[Anti-Nuke] Member update handler failed:", error);
    }
});

client.on("guildBanAdd", async (ban) => {
    try {
        await antiNuke.handleGuildBanAdd(ban);
    } catch (error) {
        console.error("[Anti-Nuke] Bot ban handler failed:", error);
    }
});

client.on("guildMemberRemove", async (member) => {
    try {
        await antiNuke.handleMemberRemove(member);
    } catch (error) {
        console.error("[Anti-Nuke] Bot kick handler failed:", error);
    }
});

client.on("messageCreate", async (message) => {
    if (message.author.bot || !message.guild) return;

    try {
        const whitelistCommandHandled = await antiNuke.handleWhitelistCommand(message);
        if (whitelistCommandHandled) return;
    } catch (error) {
        console.error("[Anti-Nuke] Whitelist command failed:", error);
        return;
    }

    try {
        await antiSpam.handleMessage(message);
    } catch (error) {
        console.error("[Anti-Spam] Unexpected error:", error);
    }

    if (message.content.trim() === "*testlog") {
        if (!message.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
            await message.reply("❌ רק מנהלי שרת יכולים להשתמש בפקודה הזאת.");
            return;
        }

        const logChannelId = process.env.SECURITY_LOG_CHANNEL_ID;

        if (!logChannelId) {
            await message.reply("❌ לא הוגדר SECURITY_LOG_CHANNEL_ID.");
            return;
        }

        try {
            const logChannel = await client.channels.fetch(logChannelId);

            if (!logChannel || !logChannel.isTextBased() || typeof logChannel.send !== "function") {
                await message.reply("❌ ערוץ הלוגים לא נמצא או שאינו ערוץ טקסט.");
                return;
            }

            await logChannel.send("🛡️ **בדיקת מערכת הלוגים הצליחה!**\nLRB BOT Security מצליח לשלוח הודעות לערוץ עדכוני אבטחה.");
            await message.reply("✅ הודעת בדיקה נשלחה לערוץ עדכוני אבטחה.");
        } catch (error) {
            console.error("[Security Logs] Test failed:", error);
            await message.reply("❌ לא הצלחתי לשלוח הודעה לערוץ הלוגים. בדוק את הרשאות הבוט בערוץ.");
        }

        return;
    }

    if (message.content.trim() === "*raidsimulate") {
        if (!message.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
            await message.reply("❌ רק מנהלי שרת יכולים להשתמש בפקודה הזאת.");
            return;
        }

        const logChannelId = process.env.SECURITY_LOG_CHANNEL_ID;
        if (!logChannelId) {
            await message.reply("❌ לא הוגדר ערוץ עדכוני אבטחה.");
            return;
        }

        try {
            const logChannel = await client.channels.fetch(logChannelId);
            if (!logChannel || !logChannel.isTextBased() || typeof logChannel.send !== "function") {
                await message.reply("❌ ערוץ עדכוני האבטחה לא נמצא או שאינו ערוץ טקסט.");
                return;
            }

            await logChannel.send({
                content: "🧪 **בדיקת סימולציה – Anti-Raid**\\nזוהו בסימולציה 8 הצטרפויות בתוך 10 שניות. בתרחיש אמיתי המערכת הייתה מפעילה חלון הגנה זמני ומנסה להעלות את רמת האימות ל־High.\\n**מצב בדיקה בלבד:** לא בוצע שינוי בהגדרות השרת, לא הופעל טיימר הגנה ולא נענש אף משתמש.",
                allowedMentions: { parse: [] }
            });
            await message.reply("✅ סימולציית Anti-Raid נשלחה לערוץ עדכוני אבטחה. זו בדיקה בלבד ולא שינתה את השרת.");
        } catch (error) {
            console.error("[Anti-Raid] Simulation failed:", error);
            await message.reply("❌ הסימולציה נכשלה. בדוק את הרשאות הבוט בערוץ עדכוני האבטחה.");
        }

        return;
    }

    if (message.content.trim() === "*raidstatus") {
        if (!message.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
            await message.reply("❌ רק מנהלי שרת יכולים להשתמש בפקודה הזאת.");
            return;
        }

        try {
            const freshGuild = await message.guild.fetch();
            const levels = {
                0: "ללא (None)",
                1: "נמוכה (Low)",
                2: "בינונית (Medium)",
                3: "גבוהה (High)",
                4: "גבוהה מאוד (Very High)"
            };
            const levelName = levels[freshGuild.verificationLevel] || "לא ידועה";

            await message.reply(
                `🛡️ **בדיקת Anti-Raid**\\nרמת האימות הנוכחית בשרת: **${levelName}**\\nהבדיקה לא משנה את הגדרות השרת ולא מפעילה מצב הגנה.`
            );
        } catch (error) {
            console.error("[Anti-Raid] Status check failed:", error);
            await message.reply("❌ לא הצלחתי לקרוא את רמת האימות של השרת.");
        }

        return;
    }

    if (message.content.trim() === "*ping") {
        await message.reply("🛡️ LRB BOT Security is active!");
    }
});

client.on("error", (error) => {
    console.error("Discord client error:", error);
});

client.login(token).catch((error) => {
    console.error("Failed to log in to Discord:", error);
    process.exit(1);
});

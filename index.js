require("dotenv").config();

const {
    Client,
    GatewayIntentBits,
    PermissionFlagsBits
} = require("discord.js");

const antiSpam = require("./src/antiSpam");
const antiRaid = require("./src/antiRaid");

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

client.on("messageCreate", async (message) => {
    if (message.author.bot || !message.guild) return;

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

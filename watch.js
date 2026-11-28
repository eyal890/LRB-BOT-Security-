const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");

const exec = promisify(execFile);
const POLL_INTERVAL_MS = 30_000;
let bot = null;
let checking = false;
let shuttingDown = false;

function startBot() {
    if (shuttingDown) return;
    console.log("[Auto Update] Starting LRB BOT Security...");
    bot = spawn(process.execPath, ["index.js"], { stdio: "inherit" });
    bot.on("exit", (code, signal) => {
        bot = null;
        if (!shuttingDown) {
            console.error(`[Auto Update] Bot stopped (code: ${code}, signal: ${signal}). Restarting in 5 seconds...`);
            setTimeout(startBot, 5000);
        }
    });
}

function stopBot() {
    return new Promise((resolve) => {
        if (!bot) return resolve();
        const current = bot;
        bot = null;
        current.once("exit", resolve);
        current.kill("SIGTERM");
        setTimeout(() => {
            if (!current.killed) current.kill("SIGKILL");
        }, 8000);
    });
}

async function run(command, args) {
    return exec(command, args, { maxBuffer: 10 * 1024 * 1024 });
}

async function rollback(previousSha) {
    console.error("[Auto Update] Update failed. Restoring the previous working version...");
    await run("git", ["reset", "--hard", previousSha]);
    await run("npm", ["install", "--ignore-scripts"]);
    startBot();
}

async function checkForUpdates() {
    if (checking || shuttingDown) return;
    checking = true;

    try {
        const status = await run("git", ["status", "--porcelain"]);
        if (status.stdout.trim()) {
            console.log("[Auto Update] Local changes detected; skipping update to protect your files.");
            return;
        }

        await run("git", ["fetch", "origin", "main"]);
        const current = (await run("git", ["rev-parse", "HEAD"])).stdout.trim();
        const latest = (await run("git", ["rev-parse", "origin/main"])).stdout.trim();

        if (current === latest) return;

        console.log("[Auto Update] New GitHub version detected. Updating...");
        await stopBot();

        try {
            await run("git", ["merge", "--ff-only", "origin/main"]);
            await run("npm", ["install", "--ignore-scripts"]);
            await run("npm", ["test"]);
            console.log("[Auto Update] Tests passed. Restarting with the new version.");
            startBot();
        } catch (error) {
            console.error("[Auto Update] Update or tests failed:", error.stderr || error.message);
            await rollback(current);
        }
    } catch (error) {
        console.error("[Auto Update] Could not check GitHub:", error.stderr || error.message);
        if (!bot && !shuttingDown) startBot();
    } finally {
        checking = false;
    }
}

async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log("[Auto Update] Shutting down...");
    await stopBot();
    process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

(async () => {
    console.log("[Auto Update] Running initial tests before starting the bot...");
    try {
        await run("npm", ["test"]);
        startBot();
        console.log("[Auto Update] Watching GitHub main every 30 seconds.");
        setInterval(checkForUpdates, POLL_INTERVAL_MS);
    } catch (error) {
        console.error("[Auto Update] Initial tests failed. Bot will not start:", error.stderr || error.message);
        process.exitCode = 1;
    }
})();

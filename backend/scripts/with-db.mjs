import { spawn } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import EmbeddedPostgres from "embedded-postgres"
import pg from "pg"

/**
 * Starts portable embedded PostgreSQL (unless localhost:<port> is already up),
 * runs the supplied shell command, and cleanly shuts PostgreSQL down afterward.
 *
 * Example:
 *   node ./scripts/with-db.mjs "npx medusa db:generate giftCardEligibility"
 */
const envPath = path.resolve(process.cwd(), ".env")
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const idx = trimmed.indexOf("=")
    if (idx === -1) continue
    const key = trimmed.slice(0, idx).trim()
    const val = trimmed.slice(idx + 1).trim()
    if (!process.env[key]) process.env[key] = val
  }
}

const command = process.argv.slice(2).join(" ")
if (!command) {
  console.error("Usage: node ./scripts/with-db.mjs <command>")
  process.exit(1)
}

const port = Number(process.env.EMBEDDED_PG_PORT || 5432)
const user = process.env.EMBEDDED_PG_USER || "postgres"
const password = process.env.EMBEDDED_PG_PASSWORD || "password"
const dbName = process.env.EMBEDDED_PG_DB || "brewpoints"
const databaseDir = path.resolve(
  process.cwd(),
  process.env.EMBEDDED_PG_DIR || "../.brewpoints-pgdata"
)

function isPortOpen(p, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port: p, host })
    socket.setTimeout(1000)
    socket.once("connect", () => {
      socket.destroy()
      resolve(true)
    })
    socket.once("timeout", () => {
      socket.destroy()
      resolve(false)
    })
    socket.once("error", () => resolve(false))
  })
}

async function ensureDatabase() {
  const client = new pg.Client({
    host: "127.0.0.1",
    port,
    user,
    password,
    database: "postgres",
  })
  await client.connect()
  const res = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [
    dbName,
  ])
  if (res.rowCount === 0) {
    await client.query(`CREATE DATABASE "${dbName}"`)
    console.log(`[with-db] Created database "${dbName}".`)
  }
  await client.end()
}

function runCommand(cmd) {
  return new Promise((resolve) => {
    const child = spawn(cmd, {
      stdio: "inherit",
      shell: true,
      env: process.env,
    })
    child.on("close", (code) => resolve(code ?? 1))
  })
}

async function main() {
  let embedded = null

  if (!(await isPortOpen(port))) {
    fs.mkdirSync(path.dirname(databaseDir), { recursive: true })
    embedded = new EmbeddedPostgres({
      databaseDir,
      user,
      password,
      port,
      persistent: true,
      autoRehydrateSymlinks: true,
      initdbFlags: ["--encoding=UTF8", "--locale=C"],
    })
    if (!fs.existsSync(path.join(databaseDir, "PG_VERSION"))) {
      console.log(`[with-db] Initializing embedded PostgreSQL in ${databaseDir}...`)
      await embedded.initialise()
    }
    console.log(`[with-db] Starting embedded PostgreSQL on port ${port}...`)
    await embedded.start()
    await ensureDatabase()
  } else {
    console.log(`[with-db] Using existing PostgreSQL on port ${port}.`)
  }

  let exitCode = 1
  try {
    exitCode = await runCommand(command)
  } finally {
    if (embedded) {
      console.log("[with-db] Stopping embedded PostgreSQL...")
      await Promise.race([
        embedded.stop().catch(() => {}),
        new Promise((r) => setTimeout(r, 5000)),
      ])
    }
  }
  process.exit(exitCode)
}

main().catch((err) => {
  console.error("[with-db] Error:", err)
  process.exit(1)
})

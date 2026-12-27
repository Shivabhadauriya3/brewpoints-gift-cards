import fs from "node:fs"
import path from "node:path"
import net from "node:net"
import EmbeddedPostgres from "embedded-postgres"
import pg from "pg"

// Load backend/.env simply without requiring extra deps
const envPath = path.resolve(process.cwd(), ".env")
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const idx = trimmed.indexOf("=")
    if (idx === -1) continue
    const key = trimmed.slice(0, idx).trim()
    const val = trimmed.slice(idx + 1).trim()
    if (!process.env[key]) {
      process.env[key] = val
    }
  }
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
    socket.once("error", () => {
      resolve(false)
    })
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
    console.log(`[db] Created database "${dbName}".`)
  } else {
    console.log(`[db] Database "${dbName}" already exists.`)
  }
  await client.end()
}

async function main() {
  if (await isPortOpen(port)) {
    console.log(
      `[db] PostgreSQL is already listening on localhost:${port}. Checking database "${dbName}"...`
    )
    try {
      await ensureDatabase()
    } catch (err) {
      console.warn(
        `[db] Could not auto-create database (using existing connection): ${err.message}`
      )
    }
    return
  }

  fs.mkdirSync(path.dirname(databaseDir), { recursive: true })

  const embedded = new EmbeddedPostgres({
    databaseDir,
    user,
    password,
    port,
    persistent: true,
    autoRehydrateSymlinks: true,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
  })

  const alreadyInitialised = fs.existsSync(path.join(databaseDir, "PG_VERSION"))
  if (!alreadyInitialised) {
    console.log(`[db] Initializing portable PostgreSQL cluster in ${databaseDir}...`)
    await embedded.initialise()
  }

  console.log(`[db] Starting portable PostgreSQL on localhost:${port}...`)
  await embedded.start()
  await ensureDatabase()

  console.log(
    `[db] Ready! Connection URL: postgres://${user}:${password}@localhost:${port}/${dbName}`
  )
  console.log("[db] Keep this terminal open (Ctrl+C to stop PostgreSQL).")

  const shutdown = async () => {
    console.log("\n[db] Stopping portable PostgreSQL...")
    try {
      await embedded.stop()
    } finally {
      process.exit(0)
    }
  }

  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)
}

main().catch((err) => {
  console.error("[db] Failed to start embedded PostgreSQL:", err)
  process.exit(1)
})

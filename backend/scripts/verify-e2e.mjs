import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

/**
 * Self-contained E2E verification runner:
 * Starts the Medusa backend, waits for /health, runs all integration tests in
 * `run-integration-tests.mjs`, and cleanly stops the backend process.
 *
 * Pair with `with-db.mjs` for zero-Docker CI / reviewer runs:
 *   node ./scripts/with-db.mjs "node ./scripts/verify-e2e.mjs"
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

const BASE_URL = process.env.MEDUSA_BACKEND_URL || "http://localhost:9000"

function waitForHealth(timeoutMs = 120000) {
  const start = Date.now()
  return new Promise((resolve, reject) => {
    const check = async () => {
      try {
        const res = await fetch(`${BASE_URL}/health`)
        if (res.ok) return resolve()
      } catch {
        // Server still booting
      }
      if (Date.now() - start > timeoutMs) {
        return reject(new Error(`Timed out waiting for ${BASE_URL}/health`))
      }
      setTimeout(check, 1000)
    }
    check()
  })
}

function killTree(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve()
    if (process.platform === "win32") {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
      })
      killer.on("close", () => resolve())
      killer.on("error", () => {
        try {
          child.kill("SIGTERM")
        } catch {}
        resolve()
      })
    } else {
      child.kill("SIGTERM")
      setTimeout(resolve, 1000)
    }
  })
}

function runScript(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      stdio: "inherit",
      shell: true,
      env: process.env,
    })
    child.on("close", (code) => resolve(code ?? 1))
  })
}

async function main() {
  console.log("[verify-e2e] Starting Medusa backend (npx medusa develop)...")
  const server = spawn("npx", ["medusa", "develop", "--port", "9000"], {
    stdio: "inherit",
    shell: true,
    env: {
      ...process.env,
      PORT: "9000",
    },
  })

  server.on("exit", (code) => {
    if (code && code !== 0) {
      console.error(`[verify-e2e] Medusa server exited early with code ${code}`)
    }
  })

  let exitCode = 1
  try {
    await waitForHealth(120000)
    console.log("[verify-e2e] Backend is healthy! Resetting inventory first...")
    const resetCode = await runScript("npx", ["medusa", "exec", "./src/scripts/reset.ts"])
    if (resetCode !== 0) {
      throw new Error(`Inventory reset failed with code ${resetCode}`)
    }
    exitCode = await runScript("node", ["./scripts/run-integration-tests.mjs"])
  } finally {
    console.log("[verify-e2e] Stopping Medusa backend...")
    await killTree(server)
  }

  process.exit(exitCode)
}

main().catch((err) => {
  console.error("[verify-e2e] Error:", err)
  process.exit(1)
})

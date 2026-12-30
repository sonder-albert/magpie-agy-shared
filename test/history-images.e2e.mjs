// Live gateway only. Use a dedicated loopback Magpie, with a signed-in
// agy-shared account. Synthetic PNGs are created in RAM. This consumes quota.
import assert from "node:assert/strict"
import { randomBytes, randomInt } from "node:crypto"
import { colors, png } from "./cards.mjs"

const base = new URL(process.env.MAGPIE_E2E_URL || "about:blank")
assert(base.protocol === "http:" && base.hostname === "127.0.0.1" && !base.username && !base.password,
  "Set MAGPIE_E2E_URL to a dedicated local gateway")
const endpoint = process.argv[2] || "codex"
const urls = { codex: "/backend-api/codex/responses", responses: "/v1/responses", chat: "/v1/chat/completions" }
assert(Object.hasOwn(urls, endpoint))
const history = Number(process.argv[3] ?? 8)
const count = Number(process.argv[4] ?? 1)
assert(Number.isInteger(history) && history >= 0 && history <= 30)
assert(Number.isInteger(count) && count >= 1 && count <= 5 && (history + 2) * count <= 48)
const model = process.env.MAGPIE_E2E_MODEL || "agy-shared/gemini-4-neon"
assert(model.startsWith("agy-shared/"))
const wide = process.argv[5] === "wide"
assert(!wide || history === 0, "wide checks a fresh request with no older message")
const chat = endpoint === "chat"
const picture = url => chat ? { type:"image_url", image_url:{url} } : { type:"input_image", image_url:url }
const text = text => ({ type:chat ? "text" : "input_text", text })
const nonce = () => randomBytes(5).toString("hex")
function prepare() {
  const id = nonce()
  const available = Object.keys(colors)
  const pick = () => available.splice(randomInt(available.length), 1)[0]
  const previous = pick(), first = pick(), second = pick()
  const messages = []
  if (history) {
    const old = Array.from({length:history}, () => picture(png([150,150,150], 800)))
    messages.push({role:"user", content:[text("These gray samples are only calibration frames."), ...old]},
      {role:"assistant",content:"Noted."},
      {role:"user",content:[text("Remember the color on this reference card."),picture(png(colors[previous], 160))]},
      {role:"assistant",content:"Noted."})
  }
  const current = [first, second]
  if (wide) current.push(previous, pick())
  const length = history ? "three" : wide ? "four" : "two"
  const prompt = "Read the last " + length + " non-gray solid color cards in attachment order" +
    (history ? " (the reference card first, then the two new cards)" : "") +
    ". Choose from RED, BLUE, GREEN and YELLOW. Output exactly " + id + " followed by one space and the " +
    length + " uppercase color words separated by single spaces. No punctuation or explanation."
  messages.push({role:"user",content:[text(prompt),...current.map(k => picture(png(colors[k], wide ? 800 : 192)))]})
  const body = JSON.stringify({model, stream:true, ...(chat ? {messages,reasoning_effort:"low"} : {input:messages,reasoning:{effort:"low"}})})
  return {id, body, expected:[id,...(history ? [previous] : []),...current].join(" ")}
}
async function send({id,body,expected}, index) {
  const started = Date.now()
  const response = await fetch(new URL(urls[endpoint],base), {
    method:"POST", headers:{"content-type":"application/json","x-magpie-session":"image-check-"+id,"x-magpie-subagent":"check-"+index},
    body, signal:AbortSignal.timeout(180000), redirect:"error"
  })
  const raw = await response.text()
  let answer = "", finished = false, error = !response.ok
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue
    const value = line.slice(5).trim()
    if (value === "[DONE]") continue
    const data = JSON.parse(value)
    if (data.error || data.type === "error" || data.type === "response.failed") error = true
    if (chat) {
      answer += data.choices?.[0]?.delta?.content || ""
      if (data.choices?.[0]?.finish_reason === "stop") finished = true
    } else {
      if (data.type === "response.output_text.delta") answer += data.delta
      if (data.type === "response.completed") finished = true
    }
  }
  const exact = answer.trim() === expected
  const category = /user location is not supported/i.test(answer + raw) ? "region" :
    /quota|rate limit/i.test(answer + raw) && !exact ? "quota" :
    error ? "api" : !finished ? "stream" : exact ? "ok" : "mismatch"
  console.log(JSON.stringify({endpoint, index, history, wide, inputBytes:Buffer.byteLength(body), http:response.status,
    finish:finished, exact, category, elapsedMs:Date.now()-started}))
  return !error && finished && exact
}
const requests = Array.from({length:count}, prepare)
const results = await Promise.allSettled(requests.map(send))
for (const r of results) if (r.status === "rejected") console.log({failed:r.reason?.name})
assert(results.every(r => r.status === "fulfilled" && r.value), "Every stream must return its own correct marker and all colors")

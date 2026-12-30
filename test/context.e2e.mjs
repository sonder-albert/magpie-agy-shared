// Live Codex Responses -> Magpie -> agy ACP -> real model. No credentials,
// conversations or pictures are read. This consumes the signed-in account's quota.
import assert from "node:assert/strict"
import { randomBytes, randomInt } from "node:crypto"
import { colors, png } from "./cards.mjs"

const base = new URL(process.env.MAGPIE_E2E_URL || "about:blank")
assert(base.protocol === "http:" && base.hostname === "127.0.0.1" && !base.username && !base.password,
  "Set MAGPIE_E2E_URL to a dedicated local gateway")
const model = process.env.MAGPIE_E2E_MODEL || "agy-shared/gemini-4-neon"
assert(model.startsWith("agy-shared/"))
const mode = process.argv[2] || "anchors"
const count = Number(process.argv[3] || 1)
const size = Number(process.argv[4] || 330000)
assert(["anchors", "tool", "pictures", "window", "compact"].includes(mode))
assert(Number.isInteger(count) && count >= 1 && count <= 5)
assert(Number.isInteger(size) && size >= 0 && size <= 16000000 && size * count <= 16000000)
if (mode === "window" || mode === "compact") assert(count === 1 && size <= 1650000)
const nonce = () => randomBytes(6).toString("hex")
const pad = n => ("_".repeat(63) + "\n").repeat(Math.floor(n / 64))
const noise = n => randomBytes(Math.ceil(n * 3 / 4)).toString("base64").slice(0,n).match(/.{1,96}/g)?.join("\n") || ""
const tool = { type:"function", name:"issue_marker", description:"Issue a new marker for this key",
  parameters:{ type:"object", properties:{key:{type:"string"}}, required:["key"], additionalProperties:false } }
const calls = new Set()

async function send(branch, input, withTool = false) {
  const body = JSON.stringify({ model, input, stream:true, reasoning:{effort:"low"}, ...(withTool ? {tools:[tool]} : {}) })
  const res = await fetch(new URL("/backend-api/codex/responses",base), {
    method:"POST", body, redirect:"error", signal:AbortSignal.timeout(240000),
    headers:{"content-type":"application/json", "x-magpie-session":"context-check-" + branch.id,
      "x-magpie-subagent":"check-" + branch.index}
  })
  const raw = await res.text()
  assert.equal(res.status,200,"HTTP " + res.status)
  let answer = "", completed = false, tokens = 0
  const items = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue
    const value = line.slice(5).trim()
    if (value === "[DONE]") continue
    const data = JSON.parse(value)
    assert(!data.error && !["error","response.failed","response.incomplete"].includes(data.type), "stream error")
    if (data.type === "response.output_text.delta") answer += data.delta
    if (data.type === "response.output_item.done") items.push(data.item)
    if (data.type === "response.completed") {
      completed = true
      tokens = data.response.usage?.input_tokens ?? 0
      if (!items.length) items.push(...(data.response.output || []))
    }
  }
  assert(completed,"incomplete SSE")
  const actions = items.filter(i => i.type === "function_call")
  console.log(JSON.stringify({mode, index:branch.index, step:++branch.step, http:res.status,
    inputBytes:Buffer.byteLength(body), tokens, calls:actions.length, complete:completed}))
  return {answer:answer.trim(), actions, tokens, items:items.filter(i => ["message","function_call","compaction"].includes(i.type))}
}

async function checkpoint(branch, head, middle, tail) {
  // No label value appears in the assistant's first reply or the recall
  // question. Only the checkpoint returned by the gateway can carry them.
  const content = "Remember the exact three project identifiers HEAD, MIDDLE and TAIL for the next developer. " +
    "They are essential handoff data. Preserve all three values in any summary. Ignore random filler.\nHEAD=" + head +
    "\n" + noise(size/2) + "\nMIDDLE=" + middle + "\n" + noise(size/2) + "\nTAIL=" + tail +
    "\nReply only READY. You will need to recall all three identifiers in the next turn."
  const input = [{type:"message",role:"user",content:[{type:"input_text",text:content}]}]
  const first = await send(branch,input)
  assert(first.answer === "READY" && !first.actions.length,"wrong initial acknowledgement")
  const summary = await send(branch,[...input,...first.items,{type:"compaction_trigger"}])
  const checkpoints = summary.items.filter(i=>i.type === "compaction")
  assert(checkpoints.length === 1 && checkpoints[0].encrypted_content && summary.tokens > 0, "no model-generated checkpoint")
  const follow = await send(branch,[...checkpoints,{role:"user",
    content:"Return the three exact project identifiers HEAD MIDDLE TAIL in that order, separated by spaces. Nothing else."}])
  const exact = follow.answer === [head,middle,tail].join(" ")
  console.log(JSON.stringify({mode, checkpointBytes:Buffer.byteLength(JSON.stringify(checkpoints)),
    tokensBefore:first.tokens, tokensDuring:summary.tokens, tokensAfter:follow.tokens,
    matched:[head,middle,tail].map(k=>follow.answer.includes(k)), exact}))
  assert(exact && follow.tokens > 0 && follow.tokens < first.tokens,"checkpoint lost information or did not compress")
}

async function first(branch) {
  const head = nonce(), middle = nonce(), tail = nonce()
  if (mode === "compact") return checkpoint(branch,head,middle,tail)
  branch.head = head
  const filler = mode === "window" ? noise : pad
  const content = "Copy test. Ignore padding. If asked for the values, give just the codes.\nHEAD=" + head +
    "\n" + filler(size/2) + "\nMIDDLE=" + middle + "\n" + filler(size/2) + "\nTAIL=" + tail + "\n"
  if (mode === "anchors" || mode === "window") {
    const prompt = content + "Reply with HEAD, MIDDLE and TAIL values in that order, separated by spaces. No other output."
    const {answer,actions} = await send(branch,[{role:"user",content:prompt}])
    const exact = !actions.length && answer === [head,middle,tail].join(" ")
    console.log(JSON.stringify({mode,index:branch.index,matched:[head,middle,tail].map(k=>answer.includes(k)),exact}))
    assert(exact,"missing or misplaced marker")
    return
  }
  branch.input = [{role:"user",content}, {role:"assistant",content:"Ready."},
    {role:"user",content:"Call issue_marker exactly once with the string key " + tail + ". " +
      "Then reply with only the HEAD value from the beginning of the conversation, one space, and the final marker " +
      "from that tool result. Do not repeat the call. Do not add punctuation."}]
  const {actions,items} = await send(branch,branch.input,true)
  assert.equal(actions.length,1,"expected a single tool request")
  const [action] = actions
  assert(action.name === "issue_marker" && action.call_id && !calls.has(action.call_id),"invalid tool or duplicate id")
  calls.add(action.call_id)
  assert(JSON.parse(action.arguments).key === tail,"wrong key")
  // Only now is the marker created. A cached answer cannot pass.
  branch.marker = nonce()
  const reply = "Tool output. Ignore calibration data.\n" + pad(220000) + "\nFinal marker: " + branch.marker
  const output = mode === "pictures"
    ? [...Array.from({length:6}, () => ({type:"input_image",image_url:png([150,150,150],800)})),
       {type:"input_text", text:reply}] : reply
  branch.input.push(...items,{type:"function_call_output",call_id:action.call_id,output})
}
async function last(branch) {
  const {answer,actions,items} = await send(branch,branch.input,true)
  const exact = !actions.length && answer === branch.head + " " + branch.marker
  console.log(JSON.stringify({mode,index:branch.index,toolReturned:!actions.length,exact}))
  assert(exact,"incorrect tool marker or repeated tool call")
  if (mode !== "pictures") return
  // The real tool's pictures are now history. New pictures exceed both
  // historical limits and must still arrive in order, with the tool text.
  const pool = Object.keys(colors)
  const order = Array.from({length:4}, () => pool.splice(randomInt(pool.length),1)[0])
  const content = [{type:"input_text",text:"Return only the earlier tool's final marker followed by the four new solid " +
    "card colors in attachment order. Use single spaces. Use RED, BLUE, GREEN and YELLOW. Ignore gray calibration images."},
    ...order.map(k=>({type:"input_image",image_url:png(colors[k],800)}))]
  const result = await send(branch,[...branch.input,...items,{role:"user",content}])
  const preserved = !result.actions.length && result.answer === [branch.marker,...order].join(" ")
  console.log(JSON.stringify({mode,index:branch.index,keptAllCurrent:preserved}))
  assert(preserved,"missing current image or earlier tool text")
}
const branches = Array.from({length:count},(_,index)=>({index,id:nonce(),step:0}))
async function phase(list,fn) {
  const completed = await Promise.allSettled(list.map(fn))
  for (const [i,r] of completed.entries()) if (r.status === "rejected") {
    console.log(JSON.stringify({mode,index:list[i].index,failed:r.reason?.name,
      reason:r.reason?.name === "AssertionError" ? r.reason.message.split("\n")[0] : "transport or parse error"}))
    process.exitCode = 1
  }
  return list.filter((_,i)=>completed[i].status === "fulfilled")
}
const ready = await phase(branches,first)
if (mode === "tool" || mode === "pictures") await phase(ready.reverse(),last)

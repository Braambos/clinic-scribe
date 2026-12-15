// Writes clinical notes and documents from the transcript with Claude.
// Calls go straight from the phone to Anthropic's API using your own key.
import Anthropic from "@anthropic-ai/sdk";

const SYSTEM = `You are a clinical documentation assistant for a UK sports massage therapist.
You turn a recorded consultation transcript (and/or the therapist's own dictated notes) into accurate treatment records.

Rules:
- These are the therapist's own notes, so write in the first person as the therapist: "I", "me", "my" (e.g. "I applied STR and MET to R hamstring", "My impression is...", "I advised..."). Never write "the therapist". Refer to the client as "the client" or "Client".
- Only record what is in the transcript. Never invent findings, test results, pain scores, techniques, dosages or advice.
- If a template item was not covered, write "Not recorded". Do not guess.
- The transcript has no speaker labels: work out from context who is the therapist and who is the client.
- Use concise, professional clinical language in British English. Standard abbreviations are fine (ROM, STR, MET, L/R, NAD).
- Record the client's own words in quotes where they matter (e.g. description of pain).
- Leave out small talk and anything not clinically relevant.
- If anything said suggests a red flag or contraindication (e.g. unexplained weight loss, night pain, numbness/tingling, saddle anaesthesia, suspected DVT, recent fracture, fever, anticoagulants), list it under a final heading "FLAGS FOR MY REVIEW". Otherwise omit that heading.
- Output plain text only, ready to paste into a practice management system: headings in CAPITALS, "-" for bullet points, no markdown (no #, no **).`;

const DOC_PROMPTS = {
  note: (s, cfg) =>
    `Write the treatment note for this ${s.type.toLowerCase()} using exactly this template's headings and order:\n\n${cfg.template}`,
  aftercare: (s, cfg) =>
    `Write a short, friendly aftercare email to the client, in the first person (I / my), from ${cfg.therapistName || "the therapist"}${cfg.clinicName ? ` at ${cfg.clinicName}` : ""}.
Summarise what was worked on in plain English, the aftercare advice and any exercises exactly as given in the session, and the follow-up plan. Do not add advice that was not given. Start with "Subject:" on the first line. Plain text.`,
  exercises: () =>
    `Write a home exercise sheet for the client listing only the exercises/stretches given in the session.
For each: name, how to do it in 2-3 simple steps, and the sets/reps/hold/frequency stated (write "as advised" if not stated). Write it as from me, the therapist, to the client. Add a short safety line: stop and contact me if pain worsens. Plain text.`,
  letter: (s, cfg) =>
    `Write a concise professional letter, in the first person (I / my), to the client's GP / referring clinician from ${cfg.therapistName || "the therapist"}${cfg.clinicName ? `, ${cfg.clinicName}` : ""}.
Include: reason for attendance, relevant history, assessment findings, treatment given, my concerns or reason for referral (only as stated), and the request. Use [square brackets] for anything I need to fill in (e.g. GP name, client DOB). Plain text.`,
};

export const DOC_LABELS = {
  note: "Treatment note",
  aftercare: "Aftercare email",
  exercises: "Exercise sheet",
  letter: "GP / referral letter",
};

export async function generateDoc({ kind, session, settings, onText }) {
  if (!settings.anthropicKey) throw new Error("Add your Anthropic key in Settings first.");
  const client = new Anthropic({ apiKey: settings.anthropicKey, dangerouslyAllowBrowser: true });

  const transcript = (session.transcript || "").trim();
  const typed = (session.typedNotes || "").trim();
  if (!transcript && !typed) throw new Error("There is no transcript or typed notes yet.");

  const parts = [
    `Session date: ${new Date(session.createdAt).toLocaleDateString("en-GB")}`,
    `Session type: ${session.type}`,
    transcript && `<transcript>\n${transcript}\n</transcript>`,
    typed && `<therapist_notes>\n${typed}\n</therapist_notes>`,
    kind !== "note" && session.docs?.note
      ? `<approved_treatment_note>\n${session.docs.note}\n</approved_treatment_note>`
      : "",
    settings.extraInstructions && `Therapist's standing preferences: ${settings.extraInstructions}`,
    DOC_PROMPTS[kind](session, settings),
  ].filter(Boolean);

  const isOpus = settings.noteModel === "claude-opus-5-5";
  const params = {
    model: settings.noteModel,
    max_tokens: 16000,
    system: SYSTEM,
    output_config: { effort: "medium" },
    messages: [{ role: "user", content: parts.join("\n\n") }],
  };
  if (isOpus) {
    // If the main model declines, the API retries on a fallback model in the same call.
    params.betas = ["server-side-fallback-2026-07-01"];
    params.fallbacks = "default";
  }

  const stream = client.beta.messages.stream(params);
  stream.on("text", (_delta, snapshot) => onText?.(snapshot));
  const msg = await stream.finalMessage();

  if (msg.stop_reason === "refusal") {
    throw new Error("The model declined to write this document. Try editing the transcript and regenerating.");
  }
  const text = msg.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  // What this call actually used, for the spending dashboard.
  const usage = {
    kind,
    model: msg.model || settings.noteModel,
    inputTokens: msg.usage?.input_tokens || 0,
    outputTokens: msg.usage?.output_tokens || 0,
    at: new Date().toISOString(),
  };
  if (msg.stop_reason === "max_tokens") return { text: text + "\n\n[Output was cut off - please regenerate.]", usage };
  return { text, usage };
}

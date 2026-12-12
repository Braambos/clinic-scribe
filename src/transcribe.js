// Speech-to-text with OpenAI's gpt-4o-mini-transcribe (about $0.003 per minute).
// The audio is sent straight from the phone to OpenAI; nothing goes via any other server.

const VOCAB =
  "Sports massage therapy consultation between a therapist and a client. " +
  "Terms: effleurage, petrissage, tapotement, soft tissue release, STR, muscle energy technique, MET, " +
  "trigger point, myofascial release, PNF, IASTM, DOMS, ITB, iliotibial band, piriformis, gluteus medius, " +
  "TFL, quadratus lumborum, erector spinae, rhomboids, levator scapulae, trapezius, rotator cuff, " +
  "supraspinatus, hamstrings, quadriceps, gastrocnemius, soleus, Achilles, plantar fascia, " +
  "patellofemoral, sciatica, range of motion, contraindications.";

function extFor(type) {
  if (type.includes("mp4")) return "m4a";
  if (type.includes("ogg")) return "ogg";
  return "webm";
}

export async function transcribe(blob, apiKey) {
  if (!apiKey) throw new Error("Add your OpenAI key in Settings first.");
  const form = new FormData();
  form.append("file", blob, `chunk.${extFor(blob.type || "")}`);
  form.append("model", "gpt-4o-mini-transcribe");
  form.append("language", "en");
  form.append("prompt", VOCAB);
  form.append("response_format", "json");

  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      msg = (await res.json()).error?.message || msg;
    } catch {}
    throw new Error(`Transcription failed: ${msg}`);
  }
  const data = await res.json();
  return (data.text || "").trim();
}

import { spawn } from "node:child_process";
import { pipeline } from "@huggingface/transformers";
import { Converter } from "opencc-js";
import ffmpeg from "ffmpeg-static";
const traditional = Converter({ from: "cn", to: "tw" });
let model;
export async function transcribe(path, progress) {
  progress(1);
  model ??= await pipeline(
    "automatic-speech-recognition",
    "Xenova/whisper-base",
    { dtype: "q8", session_options: { intraOpNumThreads: 4 } },
  );
  const decoder = spawn(
    process.env.FFMPEG_PATH || ffmpeg,
    [
      "-nostdin",
      "-protocol_whitelist",
      "file",
      "-format_whitelist",
      "mov,matroska,webm,avi",
      "-threads",
      "2",
      "-i",
      path,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-f",
      "s16le",
      "pipe:1",
    ],
    { windowsHide: true },
  );
  const exited = new Promise((resolve) => {
    decoder.once("error", () => resolve(-1));
    decoder.once("close", resolve);
  });
  let duration = 0;
  decoder.stderr.on("data", (data) => {
    const match = /Duration: (\d+):(\d+):([\d.]+)/.exec(data);
    if (match)
      duration =
        Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  });
  let buffer = Buffer.alloc(0),
    offset = 0;
  const result = [];
  async function recognize(block) {
    const samples = Float32Array.from(
      new Int16Array(block.buffer, block.byteOffset, block.length / 2),
      (x) => x / 32768,
    );
    const seconds = samples.length / 16000;
    progress(
      Math.min(
        94,
        5 + Math.floor((89 * offset) / (duration || offset + seconds)),
      ),
    );
    if (samples.some((v) => Math.abs(v) > 0.002)) {
      const { chunks } = await model(samples, {
        task: "transcribe",
        return_timestamps: true,
        language: "chinese",
        max_new_tokens: 220,
      });
      for (const chunk of chunks) {
        const text = traditional(chunk.text.trim());
        const start = offset + (chunk.timestamp[0] || 0);
        const end = offset + Math.min(seconds, chunk.timestamp[1] ?? seconds);
        if (text && end > start)
          result.push({ title: text.slice(0, 24), text, start, end });
      }
    }
    offset += seconds;
  }
  try {
    const length = 28 * 32000;
    for await (const part of decoder.stdout) {
      buffer = Buffer.concat([buffer, part]);
      while (buffer.length >= length) {
        await recognize(buffer.subarray(0, length));
        buffer = buffer.subarray(length);
      }
    }
    if ((await exited) !== 0)
      throw Error("無法讀取音軌，請確認影片可播放且含音訊");
    if (buffer.length > 3200) await recognize(buffer);
    if (!result.length) throw Error("未辨識到語音，可改用字幕檔");
    progress(97);
    return result;
  } finally {
    if (decoder.exitCode === null) decoder.kill();
  }
}

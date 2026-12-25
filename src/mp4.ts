import {
  BlobSource,
  Conversion,
  Input,
  MP4,
  Mp4OutputFormat,
  Output,
  QTFF,
  Quality,
  StreamTarget,
  type ConversionVideoOptions,
  type InputVideoTrack,
  type VideoSample
} from 'mediabunny';

/** H.264 needs about this many times the bits of HEVC, which iPhones record, to look the same. */
const H264_COST = 1.5;
const LOWEST_BITRATE = 1_000_000;

/**
 * Writes a QuickTime video to `out` as an MP4 with H.264 and AAC, which play everywhere. Tracks that already are
 * those get copied as they are. Only the dates come along from its metadata, so its location does not.
 */
export async function writeMp4(
  file: File,
  out: FileSystemWritableFileStream,
  onProgress: (part: number) => void,
  signal: AbortSignal
): Promise<void> {
  using input = new Input({ source: new BlobSource(file), formats: [QTFF, MP4] });
  const conversion = await Conversion.init({
    input,
    // The index goes first, so that a player can start before it has the whole file.
    output: new Output({ format: new Mp4OutputFormat({ fastStart: 'reserve' }), target: new StreamTarget(out, { chunked: true }) }),
    video: videoOptions,
    audio: { codec: 'aac' },
    tags: ({ date, creationTime }) => ({ date, creationTime }),
    showWarnings: false
  });
  const kept = conversion.utilizedTracks;
  const lost = conversion.discardedTracks.map((d) => d.track);
  // An iPhone adds tracks that nothing else reads. Losing the picture or all of the sound is another matter.
  if (!conversion.isValid || lost.some((t) => t.isVideoTrack()) || (lost.some((t) => t.isAudioTrack()) && !kept.some((t) => t.isAudioTrack()))) {
    throw new Error('this browser cannot convert it');
  }
  conversion.onProgress = onProgress;
  const cancel = () => void conversion.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    await conversion.execute();
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

async function videoOptions(track: InputVideoTrack): Promise<ConversionVideoOptions> {
  if ((await track.getCodec()) === 'avc') return { codec: 'avc' };
  if (isTransparent(await track.getDecoderConfig())) throw new Error('an mp4 cannot be transparent');
  const { averageBitrate } = await track.computePacketStats();
  const { bestGuessFrameRate } = await track.computeFrameRateMetrics();
  return {
    codec: 'avc',
    // Unless told, the encoder assumes 30 a second, and a video with 60 comes out twice the size.
    frameRate: bestGuessFrameRate,
    quality: new Quality({ bitrate: Math.max(LOWEST_BITRATE, Math.round(averageBitrate * H264_COST)) }),
    process: (await track.hasHighDynamicRange()) ? toStandardRange() : undefined
  };
}

/** Whether the HEVC header has the note that Apple's transparent videos carry: type 39, about alpha (165). */
function isTransparent(config: VideoDecoderConfig | null): boolean {
  if (!config?.description) return false;
  const { description } = config;
  const bytes = ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
    : new Uint8Array(description);
  return bytes.some((byte, i) => byte === 0x4e && bytes[i + 1] === 0x01 && bytes[i + 2] === 0xa5);
}

/** H.264 players expect standard colours. Drawing an HDR frame on a canvas has the browser map them. */
function toStandardRange() {
  let canvas: OffscreenCanvas | undefined;
  return (sample: VideoSample) => {
    canvas ??= new OffscreenCanvas(sample.displayWidth, sample.displayHeight);
    sample.draw(canvas.getContext('2d', { alpha: false })!, 0, 0, canvas.width, canvas.height);
    return canvas;
  };
}

import { qualities, type Quality } from '../../../../../shared/signaling'

type Dimensions = { width: number; height: number }

function targetSize(native: Dimensions, quality: Quality): Dimensions {
  const preset = qualities[quality]
  if (!preset.width || !preset.height) return native
  const portrait = native.height > native.width
  const capWidth = portrait ? preset.height : preset.width
  const capHeight = portrait ? preset.width : preset.height
  const factor = Math.min(1, capWidth / native.width, capHeight / native.height)
  return {
    width: Math.max(1, Math.floor(native.width * factor)),
    height: Math.max(1, Math.floor(native.height * factor))
  }
}

export class CaptureQuality {
  private readonly native: Dimensions

  constructor(private readonly track: MediaStreamTrack) {
    const settings = track.getSettings()
    this.native = { width: settings.width ?? 1920, height: settings.height ?? 1080 }
  }

  async constrain(quality: Quality): Promise<void> {
    const { fps } = qualities[quality]
    const frameRate = { ideal: fps, max: fps }
    const size = targetSize(this.native, quality)
    try {
      await this.track.applyConstraints({
        width: { ideal: size.width, max: size.width },
        height: { ideal: size.height, max: size.height },
        frameRate
      })
    } catch {
      // Some capture backends allow sender scaling but reject a track-size constraint.
      await this.track.applyConstraints({ frameRate })
    }
  }

  async tune(sender: RTCRtpSender, quality: Quality): Promise<void> {
    const { fps, bitrate } = qualities[quality]
    const parameters = sender.getParameters()
    const encoding = parameters.encodings[0]
    if (!encoding) throw new Error('Video RTP encoding is not negotiated')

    const size = targetSize(this.native, quality)
    const { width = this.native.width, height = this.native.height } = this.track.getSettings()
    encoding.maxBitrate = bitrate
    encoding.maxFramerate = fps
    encoding.scaleResolutionDownBy = Math.max(1, width / size.width, height / size.height)
    parameters.degradationPreference = 'maintain-resolution'
    await sender.setParameters(parameters)
  }
}

const BLOCK_SIZE = 1024;
const SWITCH_RATIO = 4;

/**
 * Transmet le son du micro par blocs datés. Garde le canal le plus fort au lieu de mélanger :
 * sur certains casques, les deux canaux sont opposés et leur mélange efface la voix.
 */
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Float32Array(BLOCK_SIZE);
    this.length = 0;
    this.channelEnergies = [];
    this.selectedChannel = 0;
  }

  process([channels]) {
    if (!this.length) this.firstFrame = currentFrame;
    channels.forEach((channel, index) => {
      const energy = channel.reduce((total, sample) => total + sample * sample, 0);
      this.channelEnergies[index] = (this.channelEnergies[index] ?? 0) * 0.999 + energy;
    });
    const loudestChannel = this.channelEnergies.indexOf(Math.max(...this.channelEnergies));
    if (this.channelEnergies[loudestChannel] > (this.channelEnergies[this.selectedChannel] ?? 0) * SWITCH_RATIO) this.selectedChannel = loudestChannel;
    const channel = channels[this.selectedChannel] ?? channels[0];
    if (channel) this.samples.set(channel, this.length);
    else this.samples.fill(0, this.length, this.length + 128);
    this.length += 128;
    if (this.length === BLOCK_SIZE) {
      this.port.postMessage({ firstFrame: this.firstFrame, samples: this.samples.slice() });
      this.length = 0;
    }
    return true;
  }
}

registerProcessor("capture", CaptureProcessor);

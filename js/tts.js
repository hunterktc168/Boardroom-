/**
 * Boardroom Web Speech API Text-to-Speech Audio Player Engine
 * Pure Vanilla ES Module — Zero dependencies
 *
 * Announces the current board member's spoken deliberation using window.speechSynthesis,
 * supporting live sentence-streaming during single-agent and multi-agent rounds,
 * ordered speaker queuing, per-persona vocal profiles, pause/resume/skip/stop controls,
 * playback speed control, and on-demand message or full-round playback.
 */

import { getSetting, setSetting } from './db.js';
import { getAgent, THE_CHAIR } from './agents.js';

/**
 * Per-persona voice & prosody differentiation
 */
const PERSONA_VOICE_PROFILES = {
  maya: {
    pitch: 1.08,
    rateOffset: 0.03,
    genderPref: 'female',
    preferredNames: ['samantha', 'ava', 'karen', 'google us english', 'zira', 'aria']
  },
  david: {
    pitch: 0.90,
    rateOffset: -0.03,
    genderPref: 'male',
    preferredNames: ['daniel', 'alex', 'arthur', 'google uk english male', 'david', 'guy']
  },
  priya: {
    pitch: 1.03,
    rateOffset: 0.0,
    genderPref: 'female',
    preferredNames: ['veena', 'rishi', 'tessa', 'google uk english female', 'serena', 'jenny']
  },
  marcus: {
    pitch: 0.95,
    rateOffset: 0.05,
    genderPref: 'male',
    preferredNames: ['alex', 'fred', 'aaron', 'google us english', 'mark', 'christopher']
  },
  elena: {
    pitch: 1.00,
    rateOffset: -0.02,
    genderPref: 'female',
    preferredNames: ['victoria', 'allison', 'moira', 'google uk english female', 'hazel', 'sonia']
  },
  sam: {
    pitch: 1.04,
    rateOffset: 0.02,
    genderPref: 'neutral',
    preferredNames: ['nicky', 'joelle', 'oliver', 'google us english', 'ryan', 'emma']
  },
  chair: {
    pitch: 0.88,
    rateOffset: -0.05,
    genderPref: 'male',
    preferredNames: ['arthur', 'daniel', 'oliver', 'google uk english male', 'george', 'ryan']
  }
};

/**
 * Expand concise role codes into natural spoken titles
 */
function expandSpokenRole(roleText = '', agentId = '') {
  const agent = getAgent(agentId) || (agentId === 'chair' ? THE_CHAIR : null);
  if (agent?.role) return agent.role;

  const map = {
    CIO: 'Chief Innovation Officer',
    VP: 'Validation Partner',
    CMO: 'Chief Marketing Officer',
    CFO: 'Chief Financial Officer',
    'COO / Strategy': 'Chief Operating Officer and Head of Strategy',
    'Head of Product': 'Customer Advocate and Head of Product',
    'Board Chair': 'The Chair',
    'The Chair': 'The Chair'
  };
  return map[roleText] || roleText || 'Board Director';
}

/**
 * Check Web Speech API support in the current browser
 */
export function isSpeechSupported() {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

/**
 * Normalize Markdown text into clean, natural spoken prose
 */
export function markdownToSpeechText(markdown = '') {
  if (!markdown) return '';

  let text = String(markdown);

  // Replace fenced code blocks with brief spoken notice
  text = text.replace(/```[\s\S]*?```/g, ' Code snippet omitted. ');

  // Remove inline code backticks while preserving identifier text
  text = text.replace(/`([^`]+)`/g, '$1');

  // Convert markdown links [label](url) -> label
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1');

  // Remove markdown heading hashes and add clean pause punctuation
  text = text.replace(/^#{1,6}\s*(.+)$/gm, '$1.');

  // Strip horizontal rules
  text = text.replace(/^\s*(?:---|\*\*\*|___)\s*$/gm, '. ');

  // Strip blockquote markers
  text = text.replace(/^\s*>\s?/gm, '');

  // Clean bullet list prefixes into readable clauses
  text = text.replace(/^\s*[-*•]\s+/gm, '');

  // Clean numbered list prefixes ("1. **Headline**: ..." -> "1, Headline: ...")
  text = text.replace(/^\s*(\d+)\.\s+/gm, '$1. ');

  // Strip bold/italic emphasis markers
  text = text.replace(/\*\*\*([^*]+)\*\*\*/g, '$1');
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  text = text.replace(/__([^_]+)__/g, '$1');
  text = text.replace(/\*([^*\n]+)\*/g, '$1');
  text = text.replace(/_([^_\n]+)_/g, '$1');

  // Replace awkward symbols for speech clarity
  text = text.replace(/&amp;/g, 'and').replace(/&/g, ' and ');
  text = text.replace(/→|->/g, ' to ');
  text = text.replace(/—|--/g, ', ');

  // Collapse line breaks into sentence pauses
  text = text.replace(/\n{2,}/g, '. ');
  text = text.replace(/\n+/g, ' ');

  // Clean duplicate punctuation & extra whitespace
  text = text.replace(/\.\s*\./g, '.');
  text = text.replace(/:\s*\./g, ':');
  text = text.replace(/\s{2,}/g, ' ').trim();

  return text;
}

/**
 * Split spoken text into sentence-bounded chunks <= maxLen characters
 * Prevents the Web Speech API ~15-second long-utterance timeout bug in Chromium.
 */
export function chunkSpeechText(text = '', maxLen = 210) {
  const cleaned = String(text || '').trim();
  if (!cleaned) return [];

  // Split on sentence endings while keeping punctuation
  const sentences = cleaned.match(/[^.!?]+(?:[.!?]+["']?|$)/g) || [cleaned];
  const chunks = [];
  let current = '';

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;

    if (sentence.length > maxLen) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      // Split overly long sentence on commas/semicolons or spaces
      const parts = sentence.split(/(?<=[,;:])\s+/);
      let sub = '';
      for (const part of parts) {
        if ((sub + ' ' + part).trim().length <= maxLen) {
          sub = (sub ? sub + ' ' : '') + part;
        } else {
          if (sub) chunks.push(sub.trim());
          if (part.length > maxLen) {
            const words = part.split(/\s+/);
            let wordBuf = '';
            for (const w of words) {
              if ((wordBuf + ' ' + w).trim().length <= maxLen) {
                wordBuf = (wordBuf ? wordBuf + ' ' : '') + w;
              } else {
                if (wordBuf) chunks.push(wordBuf.trim());
                wordBuf = w;
              }
            }
            sub = wordBuf;
          } else {
            sub = part;
          }
        }
      }
      if (sub) chunks.push(sub.trim());
      continue;
    }

    if ((current + ' ' + sentence).trim().length <= maxLen) {
      current = (current ? current + ' ' : '') + sentence;
    } else {
      if (current) chunks.push(current.trim());
      current = sentence;
    }
  }

  if (current) chunks.push(current.trim());
  return chunks;
}

class BoardroomTTSPlayer {
  constructor() {
    this.supported = isSpeechSupported();
    this.initialized = false;
    this.autoSpeak = true;
    this.rate = 1.0;
    this.voiceURI = 'auto';

    this.voices = [];
    this.queue = [];
    this.currentItem = null;
    this.status = 'idle'; // 'idle' | 'playing' | 'paused'
    this.activeUtterance = null; // Prevent GC of active SpeechSynthesisUtterance
    this.playToken = 0; // Generation token to ignore stale onend callbacks
    this.listeners = new Set();

    // Tracks live streaming extraction per messageId
    this.liveBuffers = new Map();

    if (this.supported) {
      this._loadVoices(false);
      if (typeof window.speechSynthesis.addEventListener === 'function') {
        window.speechSynthesis.addEventListener('voiceschanged', () => this._loadVoices(true));
      } else {
        window.speechSynthesis.onvoiceschanged = () => this._loadVoices(true);
      }
    }
  }

  async init() {
    if (this.initialized) return;
    this.initialized = true;
    try {
      const savedAuto = await getSetting('tts_auto_speak', 'true');
      this.autoSpeak = savedAuto !== 'false' && savedAuto !== false;

      const savedRate = parseFloat(await getSetting('tts_rate', '1.0'));
      if (Number.isFinite(savedRate) && savedRate >= 0.5 && savedRate <= 1.8) {
        this.rate = savedRate;
      }

      const savedVoice = await getSetting('tts_voice_uri', 'auto');
      if (savedVoice) {
        this.voiceURI = savedVoice;
      }
    } catch (err) {
      console.warn('TTS settings load warning:', err);
    }
    this._emit();
  }

  resetDefaults() {
    this.stop();
    this.initialized = false;
    this.autoSpeak = true;
    this.rate = 1.0;
    this.voiceURI = 'auto';
    this._emit();
  }

  _loadVoices(emit = false) {
    if (!this.supported) return;
    try {
      const allVoices = window.speechSynthesis.getVoices() || [];
      this.voices = allVoices;
      if (emit && this.listeners.size > 0) {
        this._emit();
      }
    } catch {
      this.voices = [];
    }
  }

  getAllVoices() {
    if (!this.voices || this.voices.length === 0) {
      this._loadVoices(false);
    }
    return this.voices || [];
  }

  getEnglishVoices() {
    const all = this.getAllVoices();
    const enVoices = all.filter(v => (v.lang || '').toLowerCase().startsWith('en'));
    return enVoices.length > 0 ? enVoices : all;
  }

  _selectVoiceForAgent(agentId = 'maya') {
    const all = this.getAllVoices();
    if (this.voiceURI && this.voiceURI !== 'auto' && all.length > 0) {
      const explicit = all.find(v => v.voiceURI === this.voiceURI || v.name === this.voiceURI);
      if (explicit) return explicit;
    }

    const pool = this.getEnglishVoices();
    if (!pool.length) return null;

    const profile = PERSONA_VOICE_PROFILES[agentId] || PERSONA_VOICE_PROFILES.maya;
    const lowerPool = pool.map(v => ({ voice: v, name: (v.name || '').toLowerCase() }));

    for (const pref of profile.preferredNames) {
      const match = lowerPool.find(item => item.name.includes(pref));
      if (match) return match.voice;
    }

    // Deterministic fallback spread across available voices
    const order = ['maya', 'david', 'priya', 'marcus', 'elena', 'sam', 'chair'];
    const idx = Math.max(0, order.indexOf(agentId));
    return pool[idx % pool.length];
  }

  subscribe(listener) {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState() {
    const current = this.currentItem;
    return {
      supported: this.supported,
      autoSpeak: this.autoSpeak,
      rate: this.rate,
      voiceURI: this.voiceURI,
      status: this.status,
      queueLength: this.queue.length,
      voicesCount: this.getEnglishVoices().length,
      currentItem: current
        ? {
            id: current.id,
            msgId: current.msgId,
            agentId: current.agentId,
            author: current.author,
            role: current.role,
            color: current.color,
            initials: current.initials,
            chunkIndex: current.chunkIndex,
            totalChunks: current.chunks.length,
            isLiveStreaming: !current.streamComplete
          }
        : null
    };
  }

  _emit() {
    const snapshot = this.getState();
    for (const fn of this.listeners) {
      try {
        fn(snapshot);
      } catch (err) {
        console.warn('TTS listener error:', err);
      }
    }
  }

  /**
   * Call synchronously during a Send/Listen click so browsers permit audio playback
   */
  unlockFromGesture() {
    if (!this.supported) return;
    try {
      this._loadVoices();
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    } catch {
      // Ignore browser unlock failures
    }
  }

  async setAutoSpeak(enabled) {
    this.autoSpeak = Boolean(enabled);
    await setSetting('tts_auto_speak', this.autoSpeak ? 'true' : 'false');
    if (!this.autoSpeak && this.status !== 'idle') {
      // Do not abruptly kill manual replay unless user clicks stop, just update toggle
    }
    this._emit();
  }

  async setRate(newRate) {
    const clamped = Math.max(0.5, Math.min(1.8, Number(newRate) || 1.0));
    this.rate = Math.round(clamped * 100) / 100;
    await setSetting('tts_rate', String(this.rate));
    this._emit();
  }

  async setVoiceURI(voiceURI) {
    this.voiceURI = voiceURI || 'auto';
    await setSetting('tts_voice_uri', this.voiceURI);
    this._emit();
  }

  async cycleRate() {
    const steps = [0.9, 1.0, 1.15, 1.3];
    const currentIdx = steps.findIndex(s => Math.abs(s - this.rate) < 0.05);
    const next = steps[(currentIdx + 1) % steps.length];
    await this.setRate(next);
    return next;
  }

  _buildQueueItem(msg, { includeAnnouncement = true, streamComplete = true, customText = null, customAuthor = null, customRole = null, customAgentId = null } = {}) {
    const agentId = customAgentId || msg.agentId || (msg.author === 'The Chair' ? 'chair' : 'maya');
    const agentDef = getAgent(agentId) || (agentId === 'chair' ? THE_CHAIR : null);
    const author = customAuthor || msg.author || agentDef?.name || 'Director';
    const role = customRole || expandSpokenRole(msg.role, agentId);
    const color = agentDef?.color || 'brass';
    const initials = agentDef?.initials || author.slice(0, 2).toUpperCase();

    const chunks = [];
    if (includeAnnouncement) {
      const intro = msg.isRoundSummary
        ? `${author}, Executive Round Summary.`
        : `${author}, ${role}.`;
      chunks.push(intro);
    }

    const bodyText = customText !== null ? customText : (msg.text || msg.content || '');
    const spokenBody = markdownToSpeechText(bodyText);
    if (spokenBody) {
      chunks.push(...chunkSpeechText(spokenBody));
    }

    return {
      id: `tts_${msg.id || Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      msgId: msg.id,
      agentId,
      author,
      role,
      color,
      initials,
      chunks,
      chunkIndex: 0,
      streamComplete
    };
  }

  /**
   * Immediately announce and speak a single message (cancels any active playback)
   */
  speakMessage(msg, options = {}) {
    if (!this.supported || !msg) return false;
    this.stop();
    const item = this._buildQueueItem(msg, { includeAnnouncement: true, streamComplete: true, ...options });
    if (item.chunks.length === 0) return false;
    this.queue.push(item);
    this._pumpQueue();
    return true;
  }

  /**
   * Speak David Okafor's inline validation challenge
   */
  speakChallenge(parentMsg) {
    if (!this.supported || !parentMsg?.challenge?.text) return false;
    const ch = parentMsg.challenge;
    return this.speakMessage(
      {
        id: `${parentMsg.id}_challenge`,
        agentId: 'david',
        author: 'David Okafor',
        role: 'Validation Partner',
        text: `Interrogating ${ch.targetAgentName || 'the director'}. ${ch.text}`
      },
      { includeAnnouncement: true }
    );
  }

  /**
   * Speak all director/chair messages in a round sequentially
   */
  speakRound(messages = []) {
    if (!this.supported) return false;
    const speakable = (messages || []).filter(
      m => m && m.role !== 'user' && m.author !== 'Founder' && !m.isError && (m.text || m.content || '').trim()
    );
    if (speakable.length === 0) return false;

    this.stop();
    for (const msg of speakable) {
      const item = this._buildQueueItem(msg, { includeAnnouncement: true, streamComplete: true });
      if (item.chunks.length > 0) {
        this.queue.push(item);
      }
    }
    this._pumpQueue();
    return true;
  }

  /**
   * Live Deliberation Integration:
   * Called when a board member begins speaking so the player announces them immediately.
   */
  startLiveSpeaker(msg) {
    if (!this.supported || !this.autoSpeak || !msg) return;

    const item = this._buildQueueItem(msg, {
      includeAnnouncement: true,
      streamComplete: false,
      customText: ''
    });

    this.liveBuffers.set(msg.id, {
      item,
      processedRawLength: 0,
      pendingRaw: ''
    });

    this.queue.push(item);
    if (this.status === 'idle') {
      this._pumpQueue();
    } else {
      this._emit();
    }
  }

  /**
   * Live Deliberation Integration:
   * Receives accumulated markdown text during streaming and queues completed sentences.
   */
  updateLiveSpeakerText(msgId, fullRawText = '') {
    if (!this.supported || !this.autoSpeak) return;
    const entry = this.liveBuffers.get(msgId);
    if (!entry) return;

    const delta = fullRawText.slice(entry.processedRawLength);
    if (!delta) return;

    entry.processedRawLength = fullRawText.length;
    entry.pendingRaw += delta;

    // Extract complete sentences or paragraph breaks for smooth streaming speech
    const boundaryRegex = /^([\s\S]*?(?:[.!?](?:\s+|$)|\n{2,}))([\s\S]*)$/;
    let match;
    let added = false;

    while ((match = entry.pendingRaw.match(boundaryRegex))) {
      const completeSegment = match[1];
      entry.pendingRaw = match[2] || '';

      const spoken = markdownToSpeechText(completeSegment);
      if (spoken) {
        const newChunks = chunkSpeechText(spoken);
        if (newChunks.length > 0) {
          entry.item.chunks.push(...newChunks);
          added = true;
        }
      }
    }

    if (added) {
      // If this item is currently waiting on streamed chunks, kick speech forward
      if (
        this.currentItem &&
        this.currentItem.id === entry.item.id &&
        this.status === 'playing' &&
        !this.activeUtterance
      ) {
        this._speakNextChunk();
      } else {
        this._emit();
      }
    }
  }

  /**
   * Live Deliberation Integration:
   * Flushes any trailing unpunctuated text and marks the speaker's stream complete.
   */
  finishLiveSpeaker(msg) {
    if (!msg) return;
    const entry = this.liveBuffers.get(msg.id);
    if (!entry) return;

    const fullText = msg.text || msg.content || '';
    const remainingRaw = entry.pendingRaw + fullText.slice(entry.processedRawLength);
    entry.processedRawLength = fullText.length;
    entry.pendingRaw = '';

    if (remainingRaw.trim()) {
      const spoken = markdownToSpeechText(remainingRaw);
      if (spoken) {
        const newChunks = chunkSpeechText(spoken);
        if (newChunks.length > 0) {
          entry.item.chunks.push(...newChunks);
        }
      }
    }

    entry.item.streamComplete = true;
    this.liveBuffers.delete(msg.id);

    if (
      this.currentItem &&
      this.currentItem.id === entry.item.id &&
      this.status === 'playing' &&
      !this.activeUtterance
    ) {
      this._speakNextChunk();
    } else if (this.status === 'idle' && this.queue.length > 0) {
      this._pumpQueue();
    } else {
      this._emit();
    }
  }

  pause() {
    if (!this.supported || this.status !== 'playing') return;
    try {
      window.speechSynthesis.pause();
      this.status = 'paused';
      this._emit();
    } catch {
      // Fallback: stop if pause unsupported
      this.stop();
    }
  }

  resume() {
    if (!this.supported || this.status !== 'paused') return;
    try {
      window.speechSynthesis.resume();
      this.status = 'playing';
      this._emit();
      if (!this.activeUtterance && this.currentItem) {
        this._speakNextChunk();
      }
    } catch {
      this.status = 'playing';
      this._speakNextChunk();
    }
  }

  skipNext() {
    if (!this.supported) return;
    this.playToken++;
    this.activeUtterance = null;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }

    this.currentItem = null;
    if (this.queue.length > 0) {
      this.status = 'playing';
      this._pumpQueue();
    } else {
      this.status = 'idle';
      this._emit();
    }
  }

  stop() {
    this.playToken++;
    this.activeUtterance = null;
    this.queue = [];
    this.currentItem = null;
    this.liveBuffers.clear();
    this.status = 'idle';

    if (this.supported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
    this._emit();
  }

  _pumpQueue() {
    if (!this.supported) return;

    if (!this.currentItem) {
      if (this.queue.length === 0) {
        this.status = 'idle';
        this.activeUtterance = null;
        this._emit();
        return;
      }
      this.currentItem = this.queue.shift();
      this.currentItem.chunkIndex = 0;
    }

    this.status = 'playing';
    this._speakNextChunk();
  }

  _speakNextChunk() {
    if (!this.supported || !this.currentItem || this.status !== 'playing') return;

    const item = this.currentItem;

    // Finished all currently buffered chunks for this speaker?
    if (item.chunkIndex >= item.chunks.length) {
      if (!item.streamComplete) {
        // Still streaming from LLM; wait for updateLiveSpeakerText or finishLiveSpeaker
        this.activeUtterance = null;
        this._emit();
        return;
      }

      // Move to next speaker in queue
      this.currentItem = null;
      this.activeUtterance = null;
      this._pumpQueue();
      return;
    }

    const chunkText = item.chunks[item.chunkIndex];
    const token = ++this.playToken;

    const utterance = new window.SpeechSynthesisUtterance(chunkText);
    const profile = PERSONA_VOICE_PROFILES[item.agentId] || PERSONA_VOICE_PROFILES.maya;
    const voice = this._selectVoiceForAgent(item.agentId);

    if (voice) utterance.voice = voice;
    utterance.pitch = profile.pitch;
    utterance.rate = Math.max(0.6, Math.min(1.8, this.rate + (profile.rateOffset || 0)));
    utterance.volume = 1.0;

    this.activeUtterance = utterance;
    this._emit();

    utterance.onend = () => {
      if (token !== this.playToken) return;
      this.activeUtterance = null;
      item.chunkIndex++;
      if (this.status === 'playing') {
        this._speakNextChunk();
      }
    };

    utterance.onerror = (event) => {
      if (token !== this.playToken) return;
      const errType = event?.error || '';
      this.activeUtterance = null;

      if (errType === 'interrupted' || errType === 'canceled') {
        return;
      }

      // Advance gracefully past an utterance error (e.g., not-allowed before gesture)
      console.warn('Web Speech API utterance notice:', errType);
      if (errType === 'not-allowed') {
        this.stop();
        return;
      }
      item.chunkIndex++;
      if (this.status === 'playing') {
        this._speakNextChunk();
      }
    };

    try {
      window.speechSynthesis.speak(utterance);
    } catch (err) {
      console.warn('speechSynthesis.speak failed:', err);
      this.stop();
    }
  }
}

export const ttsPlayer = new BoardroomTTSPlayer();

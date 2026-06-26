// Calendar ticket-extraction proxy
// Holds the Anthropic API key server-side and turns an uploaded ticket
// (PDF or image) into structured calendar events using Claude vision.
//
// Deploy on Render (free tier). Env vars:
//   ANTHROPIC_API_KEY   - your Anthropic API key (required)
//   ALLOWED_ORIGINS     - comma-separated origins allowed to call this proxy
//                         (defaults to the GitHub Pages site + localhost)

const express = require('express');
const cors = require('cors');
const Anthropic = require('@anthropic-ai/sdk');

const app = express();
app.use(express.json({ limit: '15mb' }));

const ALLOWED = (process.env.ALLOWED_ORIGINS ||
  'https://gomaaarchitect-coder.github.io,http://localhost:4599,http://127.0.0.1:4599')
  .split(',').map(s => s.trim());

app.use(cors({
  origin: (origin, cb) => {
    // allow same-origin / curl (no origin) and any explicitly allowed origin
    if (!origin || ALLOWED.includes(origin)) return cb(null, true);
    return cb(new Error('origin not allowed'));
  }
}));

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// JSON schema the model must fill — guarantees parseable output.
const EVENT_SCHEMA = {
  type: 'object',
  properties: {
    events: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title:      { type: 'string' },
          date:       { type: 'string', description: 'YYYY-MM-DD' },
          all_day:    { type: 'boolean' },
          start_time: { type: 'string', description: '24h HH:MM, or empty string' },
          end_time:   { type: 'string', description: '24h HH:MM, or empty string' },
          location:   { type: 'string' },
          notes:      { type: 'string' }
        },
        required: ['title', 'date', 'all_day', 'start_time', 'end_time', 'location', 'notes'],
        additionalProperties: false
      }
    }
  },
  required: ['events'],
  additionalProperties: false
};

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

app.get('/', (_req, res) => res.send('Calendar extraction proxy is running.'));

app.post('/extract', async (req, res) => {
  try {
    const { fileBase64, mediaType, today } = req.body || {};
    if (!fileBase64) return res.status(400).json({ error: 'missing fileBase64' });

    let source;
    if (mediaType === 'application/pdf') {
      source = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: fileBase64 } };
    } else if (IMAGE_TYPES.includes(mediaType)) {
      source = { type: 'image', source: { type: 'base64', media_type: mediaType, data: fileBase64 } };
    } else {
      return res.status(400).json({ error: 'unsupported file type: ' + mediaType + ' (use PDF, PNG, JPEG, WebP, or GIF)' });
    }

    const system =
      `You extract calendar events from tickets, booking confirmations, invitations, and similar documents or images. ` +
      `Today's date is ${today || 'unknown'}; resolve any relative dates against it. ` +
      `Return every distinct dated event you find (e.g. an outbound and a return flight are two events). ` +
      `Use 24-hour HH:MM times in the document's local time. If a time is not given, set all_day to true and leave the time fields empty. ` +
      `Put gate/seat/reference/confirmation numbers and other useful details into notes. ` +
      `If the file contains no datable event, return an empty events array.`;

    const msg = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 2000,
      system,
      output_config: {
        effort: 'low',
        format: { type: 'json_schema', schema: EVENT_SCHEMA }
      },
      messages: [{
        role: 'user',
        content: [
          source,
          { type: 'text', text: 'Extract all calendar events from this file as JSON.' }
        ]
      }]
    });

    const textBlock = msg.content.find(b => b.type === 'text');
    const parsed = JSON.parse(textBlock.text);
    return res.json(parsed);
  } catch (err) {
    console.error('extract error:', err);
    return res.status(500).json({ error: err.message || 'extraction failed' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Calendar extraction proxy listening on ' + PORT));

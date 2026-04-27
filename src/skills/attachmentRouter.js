/**
 * Attachment Router (PRD-006)
 * 
 * Routes classified attachments to the correct processing engine:
 *   - structured → structuredFileParser (PRD-004)
 *   - video → videoFrameExtractor (PRD-005)
 *   - image → existing OCR pipeline (extractor.py)
 * 
 * Priority queue: structured first, then videos, then images.
 * 
 * Usage:
 *   const { createAttachmentQueue, processQueue } = require('./attachmentRouter');
 *   const queue = createAttachmentQueue();
 *   queue.add({ filePath, filename, mimeType, timestamp });
 *   const results = await processQueue(queue, { receiptsDir, onResult });
 */

const path = require('path');
const { classifyAttachment, detectBankFromFile, previewFileContent } = require('./attachmentClassifier');
const { parseFile } = require('./structuredFileParser/index');
const { extractVideoFrames } = require('./videoFrameExtractor/index');

// Priority: structured=0 (highest), video=1, image=2 (lowest)
const PRIORITY_MAP = { structured: 0, video: 1, image: 2 };

/**
 * Create a priority queue for attachments.
 */
function createAttachmentQueue() {
  const items = [];

  return {
    add({ filePath, filename, mimeType, timestamp }) {
      const fileType = classifyAttachment(filename || path.basename(filePath), mimeType);
      const priority = PRIORITY_MAP[fileType] ?? 2;

      const preview = fileType === 'structured' ? previewFileContent(filePath) : null;
      const bank = detectBankFromFile(filename || path.basename(filePath), preview);

      items.push({
        filePath,
        filename: filename || path.basename(filePath),
        mimeType,
        timestamp: timestamp || Date.now(),
        fileType,
        bank,
        priority,
      });

      // Sort: by priority first, then by timestamp (chronological within tier)
      items.sort((a, b) => a.priority - b.priority || a.timestamp - b.timestamp);
    },

    getAll() {
      return [...items];
    },

    size() {
      return items.length;
    },

    summary() {
      const counts = { structured: 0, video: 0, image: 0 };
      for (const item of items) {
        counts[item.fileType] = (counts[item.fileType] || 0) + 1;
      }
      return counts;
    },
  };
}

/**
 * Route a single attachment to the correct processing engine.
 */
async function routeAttachment(filePath, fileType, bank, options = {}) {
  const { receiptsDir = 'data/receipts' } = options;

  switch (fileType) {
    case 'structured': {
      // Route to structured file parser (PRD-004)
      const result = await parseFile(filePath, { bank });
      console.log(
        `[ROUTER] Structured: ${path.basename(filePath)} → ${result.meta.row_count} records (bank=${bank})`
      );
      return {
        type: 'structured',
        bank,
        records: result.records,
        meta: result.meta,
      };
    }

    case 'video': {
      // Route to video frame extractor (PRD-005)
      const result = extractVideoFrames(filePath, receiptsDir);
      console.log(
        `[ROUTER] Video: ${path.basename(filePath)} → ${result.written_count} frames extracted`
      );
      return {
        type: 'video',
        frames: result.written || [],
        meta: {
          video: result.video,
          total_sampled: result.total_sampled,
          written_count: result.written_count,
          skipped_duplicate: result.skipped_duplicate,
        },
      };
    }

    case 'image':
    default: {
      // Existing OCR path — no change. Return null to signal "use existing pipeline".
      console.log(`[ROUTER] Image: ${path.basename(filePath)} → OCR pipeline`);
      return {
        type: 'image',
        filePath,
        message: 'Route to existing OCR pipeline (processOcrResults)',
      };
    }
  }
}

/**
 * Process all items in the queue in priority order.
 * Calls onResult(item, result) for each processed item.
 */
async function processQueue(queue, options = {}) {
  const { receiptsDir = 'data/receipts', onResult } = options;
  const items = queue.getAll();
  const summary = queue.summary();

  console.log(
    `[ROUTER] Queue: ${summary.structured} structured, ${summary.video} videos, ${summary.image} images`
  );

  if (summary.structured > 0) {
    console.log('[ROUTER] Processing structured files first...');
  }

  const results = [];

  for (const item of items) {
    try {
      const result = await routeAttachment(
        item.filePath,
        item.fileType,
        item.bank,
        { receiptsDir }
      );

      results.push({ item, result });

      if (onResult) {
        await onResult(item, result);
      }
    } catch (err) {
      console.error(`[ROUTER] Error processing ${item.filename}:`, err.message);
      results.push({ item, error: err.message });
    }
  }

  return results;
}

module.exports = {
  createAttachmentQueue,
  routeAttachment,
  processQueue,
};

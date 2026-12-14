const DEFAULT_MAX_BYTES = 100 * 1024 * 1024;

/**
 * Reads an HTTP response body into a Buffer while enforcing a strict byte limit.
 */
async function readResponseBufferWithLimit(response, maxBytes = DEFAULT_MAX_BYTES, label = 'Payload') {
    const contentLength = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        throw new Error(`${label} exceeded maximum allowed size (${contentLength} bytes).`);
    }
    if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const chunks = [];
        let total = 0;
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
                total += chunk.byteLength;
                if (total > maxBytes) {
                    await reader.cancel().catch(() => {});
                    throw new Error(`${label} exceeded maximum allowed size.`);
                }
                chunks.push(chunk);
            }
        } finally {
            if (typeof reader.releaseLock === 'function') {
                try { reader.releaseLock(); } catch (_) {}
            }
        }
        return Buffer.concat(chunks, total);
    }
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > maxBytes) {
        throw new Error(`${label} exceeded maximum allowed size.`);
    }
    return Buffer.from(arrayBuffer);
}

module.exports = {
    readResponseBufferWithLimit
};

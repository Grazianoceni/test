import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";

// Disable strict TLS checking for IPTV servers with self-signed or expired certificates
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // Proxy endpoint for Xtream API
  app.post("/api/xtream", async (req, res) => {
    try {
      const { url, params } = req.body;
      
      if (!url) {
        return res.status(400).json({ error: "URL is required" });
      }

      const targetUrl = new URL(url);
      
      // Add params to URL
      if (params) {
        for (const [key, value] of Object.entries(params)) {
          targetUrl.searchParams.append(key, String(value));
        }
      }

      const response = await fetch(targetUrl.toString(), {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        },
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const data = await response.json();
      res.json(data);
    } catch (error: any) {
      let errorMessage = "Failed to fetch from Xtream API";
      if (error.cause?.code === 'ENOTFOUND') {
        try {
          const hostname = new URL(req.body.url).hostname;
          errorMessage = `Could not resolve server address (${hostname}). Please check if the URL is correct.`;
        } catch {
          errorMessage = `Could not resolve server address. Please check if the URL is correct.`;
        }
        console.error(`Proxy error: ENOTFOUND - ${errorMessage}`);
      } else if (error.cause?.code === 'ECONNREFUSED') {
        errorMessage = `Connection refused by server. Please check the URL and port.`;
        console.error(`Proxy error: ECONNREFUSED - ${errorMessage}`);
      } else if (error.cause?.code === 'ETIMEDOUT') {
        errorMessage = `Connection timed out. The server might be down or blocking requests.`;
        console.error(`Proxy error: ETIMEDOUT - ${errorMessage}`);
      } else {
        errorMessage = error.cause?.message || error.message || "Unknown error occurred";
        console.error("Proxy error:", error.cause || error);
      }
      
      res.status(500).json({ error: errorMessage });
    }
  });

  // Proxy endpoint for video streams (to bypass CORS)
  app.get("/api/stream", async (req, res) => {
    try {
      const streamUrl = req.query.url;
      if (!streamUrl || typeof streamUrl !== 'string') {
        return res.status(400).send("URL is required");
      }

      const response = await fetch(streamUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
          ...(req.headers.range ? { "Range": req.headers.range } : {})
        },
      });

      if (!response.ok) {
        return res.status(response.status).send(response.statusText);
      }

      // Forward headers
      const headersToForward = [
        'content-type',
        'content-length',
        'accept-ranges',
        'content-range',
      ];

      headersToForward.forEach(header => {
        const value = response.headers.get(header);
        if (value) {
          res.setHeader(header, value);
        }
      });

      // Enable CORS for the proxy
      res.setHeader('Access-Control-Allow-Origin', '*');

      // Pipe the response
      if (response.body) {
        // @ts-ignore
        const reader = response.body.getReader();
        
        req.on('close', () => {
          reader.cancel();
        });

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(value);
        }
        res.end();
      } else {
        res.end();
      }
    } catch (error: any) {
      if (!res.headersSent) {
        if (error.cause?.code === 'ENOTFOUND') {
          console.error(`Stream proxy error: ENOTFOUND - Could not resolve server address.`);
          res.status(502).send("Could not resolve server address.");
        } else if (error.cause?.code === 'ECONNREFUSED') {
          console.error(`Stream proxy error: ECONNREFUSED - Connection refused by server.`);
          res.status(502).send("Connection refused by server.");
        } else if (error.cause?.code === 'ETIMEDOUT') {
          console.error(`Stream proxy error: ETIMEDOUT - Connection timed out.`);
          res.status(504).send("Connection timed out.");
        } else {
          console.error("Stream proxy error:", error.cause || error);
          res.status(500).send("Failed to proxy stream");
        }
      } else {
        console.error("Stream proxy error (headers already sent):", error.cause?.message || error.message || error);
      }
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();

import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs/promises";

async function startServer() {
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"]
    }
  });

  const PORT = 3000;

  // Signaling logic
  io.on("connection", (socket) => {
    console.log(`[SERVER] User connected: ${socket.id}`);

    socket.on("create-room", (roomId) => {
      socket.join(roomId);
      console.log(`[SERVER] Room created: ${roomId} by ${socket.id}`);
    });

    socket.on("join-room", (roomId) => {
      const room = io.sockets.adapter.rooms.get(roomId);
      console.log(`[SERVER] Join request for ${roomId} from ${socket.id}. Room size: ${room ? room.size : 0}`);
      if (room && room.size < 2) {
        socket.join(roomId);
        socket.to(roomId).emit("player-joined", socket.id);
        console.log(`[SERVER] User ${socket.id} joined room ${roomId}`);
      } else {
        socket.emit("error", "Room is full or doesn't exist");
      }
    });

    socket.on("signal", ({ roomId, signal }) => {
      socket.to(roomId).emit("signal", signal);
    });

    socket.on("disconnect", () => {
      console.log(`[SERVER] User disconnected: ${socket.id}`);
    });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
    
    // Explicitly handle index.html for the root and other paths in SPA mode
    app.get("*", async (req, res, next) => {
      const url = req.originalUrl;
      try {
        let template = await vite.transformIndexHtml(url, 
          await fs.readFile(path.resolve(process.cwd(), "index.html"), "utf-8")
        );
        res.status(200).set({ "Content-Type": "text/html" }).end(template);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();

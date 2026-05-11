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
  const activeRooms = new Map<string, string>(); // roomId -> hostId

  io.on("connection", (socket) => {
    console.log(`[SERVER] Node Link established: ${socket.id} (Network load: ${io.engine.clientsCount})`);

    socket.on("create-room", (roomId) => {
      socket.join(roomId);
      activeRooms.set(roomId, socket.id);
      console.log(`[SERVER] Protocol cluster ${roomId} initiated by ${socket.id}`);
      socket.emit("room-created", roomId);
    });

    socket.on("join-room", (roomId) => {
      const room = io.sockets.adapter.rooms.get(roomId);
      const roomSize = room ? room.size : 0;
      
      console.log(`[SERVER] Join request for cluster ${roomId}. Active: ${activeRooms.has(roomId)}, Current bandwidth: ${roomSize}/2`);
      
      if (activeRooms.has(roomId) && roomSize === 1) {
        socket.join(roomId);
        // Notify the host immediately
        socket.to(roomId).emit("player-joined", { id: socket.id, roomId });
        // Confirm to joiner
        socket.emit("joined-room", roomId);
        console.log(`[SERVER] Peer ${socket.id} synchronized to cluster ${roomId}`);
      } else if (roomSize >= 2) {
        socket.emit("error", "Target cluster is at maximum capacity (2/2)");
      } else {
        socket.emit("error", "Cluster ID not found or protocol timed out.");
      }
    });

    socket.on("signal", ({ roomId, signal }) => {
      if (!roomId || !signal) return;
      // High-frequency signaling relay
      socket.to(roomId).emit("signal", signal);
    });

    socket.on("disconnecting", () => {
      socket.rooms.forEach(room => {
        if (activeRooms.has(room)) {
          // Notify others in the room
          socket.to(room).emit("player-left", socket.id);
          
          const roomObj = io.sockets.adapter.rooms.get(room);
          // If this is the last person, or if the host leaves, dissolve the room
          if (!roomObj || roomObj.size <= 1) {
            activeRooms.delete(room);
            console.log(`[SERVER] Cluster ${room} dissolved`);
          }
        }
      });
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

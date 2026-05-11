import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { createServer as createViteServer } from "vite";
import path from "path";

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
    console.log("User connected:", socket.id);

    socket.on("create-room", (roomId) => {
      socket.join(roomId);
      console.log(`User ${socket.id} created room ${roomId}`);
    });

    socket.on("join-room", (roomId) => {
      const room = io.sockets.adapter.rooms.get(roomId);
      if (room && room.size < 2) {
        socket.join(roomId);
        socket.to(roomId).emit("player-joined", socket.id);
        console.log(`User ${socket.id} joined room ${roomId}`);
      } else {
        socket.emit("error", "Room is full or doesn't exist");
      }
    });

    socket.on("signal", ({ roomId, signal }) => {
      socket.to(roomId).emit("signal", signal);
    });

    socket.on("disconnect", () => {
      console.log("User disconnected:", socket.id);
    });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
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

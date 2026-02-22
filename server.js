const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(__dirname + '/public'));

let waitingPlayer = null;

const rooms = {};

io.on('connection', (socket) => {
    console.log('A user connected:', socket.id);

    // Matching logic
    if (waitingPlayer) {
        // Start a game
        const roomId = 'room_' + socket.id;
        const player1 = waitingPlayer;
        const player2 = socket;

        waitingPlayer = null;

        player1.join(roomId);
        player2.join(roomId);

        rooms[roomId] = {
            players: [player1.id, player2.id],
            choices: {}
        };

        player1.roomId = roomId;
        player2.roomId = roomId;

        io.to(roomId).emit('gameStart', { message: '対戦相手が見つかりました！手を選んでください。' });
        
        console.log(`Game started in ${roomId}`);
    } else {
        waitingPlayer = socket;
        socket.emit('waiting', { message: '対戦相手を探しています...' });
    }

    // Handle player choice
    socket.on('choice', (choice) => {
        const roomId = socket.roomId;
        if (!roomId || !rooms[roomId]) return;

        const room = rooms[roomId];
        room.choices[socket.id] = choice;

        socket.emit('waitResult', { message: '相手の選択を待っています...' });

        // Check if both have chosen
        if (Object.keys(room.choices).length === 2) {
            const [p1Id, p2Id] = room.players;
            const p1Choice = room.choices[p1Id];
            const p2Choice = room.choices[p2Id];

            const resultP1 = judge(p1Choice, p2Choice);
            const resultP2 = judge(p2Choice, p1Choice);

            io.sockets.sockets.get(p1Id).emit('result', { 
                result: resultP1, 
                opponentChoice: p2Choice,
                myChoice: p1Choice 
            });
            io.sockets.sockets.get(p2Id).emit('result', { 
                result: resultP2, 
                opponentChoice: p1Choice,
                myChoice: p2Choice 
            });

            // Clean up room
            delete rooms[roomId];
            
            // Disconnect old sockets from room properties so they can play again by refreshing
            io.sockets.sockets.get(p1Id).roomId = null;
            io.sockets.sockets.get(p2Id).roomId = null;
        }
    });

    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);
        if (waitingPlayer === socket) {
            waitingPlayer = null;
        }
        
        const roomId = socket.roomId;
        if (roomId && rooms[roomId]) {
            socket.to(roomId).emit('opponentDisconnected', { message: '対戦相手が切断しました' });
            delete rooms[roomId];
        }
    });
});

// Rock-Paper-Scissors judge logic
function judge(p1, p2) {
    if (p1 === p2) return 'draw';
    if (
        (p1 === 'rock' && p2 === 'scissors') ||
        (p1 === 'scissors' && p2 === 'paper') ||
        (p1 === 'paper' && p2 === 'rock')
    ) {
        return 'win';
    }
    return 'lose';
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running on port ${PORT}`);
});

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.static(__dirname + '/public'));

// ユーザー情報を管理: socket.id をキーに { id, name, status: 'idle' | 'lobby' | 'playing' } を保持
const users = {};
const rooms = {};

io.on('connection', (socket) => {
    console.log('User connected:', socket.id);

    users[socket.id] = { id: socket.id, name: null, status: 'idle' };

    // 1. ログイン（名前入力を受け付ける）
    socket.on('login', (name) => {
        if (!name) return;
        users[socket.id].name = name;
        users[socket.id].status = 'lobby';
        broadcastLobby(); // 更新されたロビーを全員に送信
    });

    // 2. 対戦の申し込み
    socket.on('requestGame', (targetId) => {
        if (!users[socket.id] || users[socket.id].status !== 'lobby') return;

        const targetUser = users[targetId];
        if (targetUser && targetUser.status === 'lobby') {
            // 申し込まれた相手に対して、申し込み画面を表示するようイベントを送る
            io.to(targetId).emit('gameRequestReceived', {
                fromId: socket.id,
                fromName: users[socket.id].name
            });
        }
    });

    // 3. 申し込みを受諾する
    socket.on('acceptGame', (requesterId) => {
        if (!users[socket.id] || users[socket.id].status !== 'lobby') return;
        const requesterUser = users[requesterId];

        if (requesterUser && requesterUser.status === 'lobby') {
            // 両方がロビーにいるなら対戦開始
            users[socket.id].status = 'playing';
            requesterUser.status = 'playing';

            const roomId = 'room_' + socket.id + '_' + requesterId;
            socket.join(roomId);

            const requesterSocket = io.sockets.sockets.get(requesterId);
            if (requesterSocket) requesterSocket.join(roomId);

            rooms[roomId] = {
                players: [socket.id, requesterId],
                choices: {}
            };

            socket.roomId = roomId;
            if (requesterSocket) requesterSocket.roomId = roomId;

            // それぞれに相手の名前を含めてゲーム開始イベントを送信
            io.to(socket.id).emit('gameStart', { opponentName: requesterUser.name });
            if (requesterSocket) {
                io.to(requesterId).emit('gameStart', { opponentName: users[socket.id].name });
            }

            // 対戦に入った人をロビー一覧から消すために更新
            broadcastLobby();
        } else {
            // 相手が退出したか、すでに対戦中
            socket.emit('systemMessage', { message: '相手は現在対戦できません。' });
        }
    });

    // 4. 申し込みを断る
    socket.on('declineGame', (requesterId) => {
        io.to(requesterId).emit('gameDeclined', {
            fromName: users[socket.id]?.name || '相手'
        });
    });

    // じゃんけんの手を受信
    socket.on('choice', (choice) => {
        const roomId = socket.roomId;
        if (!roomId || !rooms[roomId]) return;

        const room = rooms[roomId];
        room.choices[socket.id] = choice;

        socket.emit('waitResult', { message: '相手の選択を待っています...' });

        // 両方とも手を選んだか判定
        if (Object.keys(room.choices).length === 2) {
            const [p1Id, p2Id] = room.players;
            const p1Choice = room.choices[p1Id];
            const p2Choice = room.choices[p2Id];

            const resultP1 = judge(p1Choice, p2Choice);
            const resultP2 = judge(p2Choice, p1Choice);

            io.to(p1Id).emit('result', {
                result: resultP1,
                opponentChoice: p2Choice,
                myChoice: p1Choice,
                opponentName: users[p2Id]?.name
            });
            io.to(p2Id).emit('result', {
                result: resultP2,
                opponentChoice: p1Choice,
                myChoice: p2Choice,
                opponentName: users[p1Id]?.name
            });

            // ゲーム終了後、ルーム削除
            delete rooms[roomId];
        }
    });

    // ロビーへ戻る処理（対戦終了後）
    socket.on('returnToLobby', () => {
        if (!users[socket.id]) return;
        const roomId = socket.roomId;
        if (roomId) {
            socket.leave(roomId);
            socket.roomId = null;
        }
        users[socket.id].status = 'lobby';
        broadcastLobby();
    });

    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);

        const roomId = socket.roomId;
        if (roomId && rooms[roomId]) {
            socket.to(roomId).emit('opponentDisconnected', { message: '対戦相手が切断しました' });

            const room = rooms[roomId];
            const otherPlayerId = room.players.find(id => id !== socket.id);
            if (otherPlayerId && users[otherPlayerId]) {
                users[otherPlayerId].status = 'lobby'; // 残された側をロビーに戻す
                const otherSocket = io.sockets.sockets.get(otherPlayerId);
                if (otherSocket) otherSocket.roomId = null;
            }
            delete rooms[roomId];
        }

        delete users[socket.id];
        broadcastLobby();
    });

    function broadcastLobby() {
        const lobbyUsers = Object.values(users)
            .filter(u => u.status === 'lobby' && u.name != null)
            .map(u => ({ id: u.id, name: u.name }));

        io.emit('lobbyUpdate', lobbyUsers);
    }
});

// じゃんけん勝ち負け判定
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

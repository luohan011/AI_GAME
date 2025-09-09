
const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const app = express();
const PORT = 8080;
const JWT_SECRET = 'your_jwt_secret_key';

// 数据库配置
const dbConfig = {
    host: 'm11108.mars.test.mysql.ljnode.com',
    port: 11108,
    user: 'root',
    password: '9EcUS7FMXJ',
    database: 'gamesss',
    charset: 'utf8mb4'
};

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

const pool = mysql.createPool(dbConfig);

// 密码加密
function hashPassword(password) {
    return crypto.createHash('sha256').update(password).digest('hex');
}

// JWT验证中间件
const auth = (req, res, next) => {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: '未登录' });

    try {
        const user = jwt.verify(token, JWT_SECRET);
        req.user = user;
        next();
    } catch (err) {
        console.error('JWT验证错误:', err);
        res.status(401).json({ error: '登录已过期或无效' });
    }
};

// 注册
app.post('/api/register', async (req, res) => {
    try {
        const { username, password } = req.body;
        if (!username || !password) {
            return res.status(400).json({ error: '用户名和密码不能为空' });
        }

        const hashedPassword = hashPassword(password);
        await pool.query('INSERT INTO users (username, password) VALUES (?, ?)', [username, hashedPassword]);
        res.json({ message: '注册成功' });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// 登录
app.post('/api/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        const hashedPassword = hashPassword(password);
        
        const [users] = await pool.query('SELECT * FROM users WHERE username = ? AND password = ?', [username, hashedPassword]);
        if (users.length === 0) {
            return res.status(401).json({ error: '用户名或密码错误' });
        }

        const user = users[0];
        await pool.query('UPDATE users SET last_login = NOW() WHERE id = ?', [user.id]);
        
        const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '24h' });
        res.json({ token, user: { id: user.id, username: user.username } });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// 保存游戏分数
app.post('/api/scores', auth, async (req, res) => {
    try {
        const { score } = req.body;
        await pool.query('INSERT INTO game_records (user_id, score) VALUES (?, ?)', [req.user.id, score]);
        res.json({ message: '分数已保存' });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// 获取个人历史记录
app.get('/api/scores', auth, async (req, res) => {
    try {
        const [records] = await pool.query(
            'SELECT score, created_at FROM game_records WHERE user_id = ? ORDER BY score DESC LIMIT 10',
            [req.user.id]
        );
        res.json(records);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// 获取排行榜
app.get('/api/leaderboard', async (req, res) => {
    try {
        // 获取总排行榜（最高分）
        const [topScores] = await pool.query(`
            SELECT 
                u.username,
                MAX(g.score) as highest_score,
                COUNT(g.id) as total_games,
                ROUND(AVG(g.score), 2) as avg_score,
                MIN(g.created_at) as first_game,
                MAX(g.created_at) as last_game
            FROM users u
            LEFT JOIN game_records g ON u.id = g.user_id
            GROUP BY u.id, u.username
            HAVING highest_score IS NOT NULL
            ORDER BY highest_score DESC
            LIMIT 10
        `);

        // 获取最近24小时的记录
        const [recentScores] = await pool.query(`
            SELECT 
                u.username,
                g.score,
                g.created_at
            FROM game_records g
            JOIN users u ON g.user_id = u.id
            WHERE g.created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
            ORDER BY g.score DESC
            LIMIT 5
        `);

        res.json({
            topScores,
            recentScores
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// 获取用户活跃度分析数据
app.get('/api/analytics/user-activity', auth, async (req, res) => {
    try {
        // 获取日期范围参数，默认为最近7天
        const days = parseInt(req.query.days) || 7;
        
        // 每日活跃用户数趋势
        const [dailyActiveUsers] = await pool.query(`
            SELECT 
                DATE(created_at) as date,
                COUNT(DISTINCT user_id) as active_users
            FROM game_records
            WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
            GROUP BY DATE(created_at)
            ORDER BY date
        `, [days]);
        
        // 用户游戏时段分布
        const [hourlyDistribution] = await pool.query(`
            SELECT 
                HOUR(created_at) as hour,
                COUNT(*) as game_count
            FROM game_records
            WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
            GROUP BY HOUR(created_at)
            ORDER BY hour
        `, [days]);
        
        // 确保即使没有数据也返回空数组而不是undefined
        res.json({
            dailyActiveUsers: dailyActiveUsers || [],
            hourlyDistribution: hourlyDistribution || []
        });
    } catch (err) {
        console.error('用户活跃度分析API错误:', err);
        res.status(400).json({ error: err.message });
    }
});

// 获取游戏表现分析数据
app.get('/api/analytics/game-performance', auth, async (req, res) => {
    try {
        // 获取日期范围参数，默认为最近7天
        const days = parseInt(req.query.days) || 7;
        
        // 分数分布情况
        const [scoreDistribution] = await pool.query(`
            SELECT 
                CASE
                    WHEN score < 20 THEN '0-20'
                    WHEN score < 40 THEN '20-40'
                    WHEN score < 60 THEN '40-60'
                    WHEN score < 80 THEN '60-80'
                    ELSE '80+'
                END as score_range,
                COUNT(*) as count
            FROM game_records
            WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
            GROUP BY score_range
            ORDER BY score_range
        `, [days]);
        
        // 高分玩家占比（分数大于60的玩家）
        const [highScoreRatio] = await pool.query(`
            SELECT 
                COUNT(CASE WHEN score >= 60 THEN 1 END) as high_score_count,
                COUNT(*) as total_count
            FROM game_records
            WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
        `, [days]);
        
        // 确保即使没有数据也返回空数组而不是undefined
        res.json({
            scoreDistribution: scoreDistribution || [],
            highScoreRatio: highScoreRatio[0] || { high_score_count: 0, total_count: 0 }
        });
    } catch (err) {
        console.error('游戏表现分析API错误:', err);
        res.status(400).json({ error: err.message });
    }
});

// 获取用户价值分析数据
app.get('/api/analytics/user-value', auth, async (req, res) => {
    try {
        // 获取日期范围参数，默认为最近30天
        const days = parseInt(req.query.days) || 30;
        
        // 用户游戏频次排名
        const [userFrequency] = await pool.query(`
            SELECT 
                u.username,
                COUNT(*) as game_count
            FROM game_records g
            JOIN users u ON g.user_id = u.id
            GROUP BY g.user_id, u.username
            ORDER BY game_count DESC
            LIMIT 10
        `);
        
        // 新用户留存率（注册后有至少2次游戏记录的用户比例）
        const [newUserRetention] = await pool.query(`
            SELECT 
                COUNT(DISTINCT CASE WHEN game_count >= 2 THEN u.id END) as retained_users,
                COUNT(DISTINCT u.id) as total_new_users
            FROM users u
            LEFT JOIN (
                SELECT user_id, COUNT(*) as game_count
                FROM game_records
                GROUP BY user_id
            ) g ON u.id = g.user_id
            WHERE u.created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
        `, [days]);
        
        // 活跃用户贡献度（游戏次数前20%的用户贡献的游戏比例）- 不使用WITH子句
        // 先计算总游戏次数
        const [totalGames] = await pool.query(`
            SELECT SUM(game_count) as total
            FROM (
                SELECT user_id, COUNT(*) as game_count
                FROM game_records
                GROUP BY user_id
            ) as user_games
        `);
        
        // 计算前20%用户的游戏次数
        const [userCount] = await pool.query(`
            SELECT COUNT(DISTINCT user_id) as count
            FROM game_records
        `);
        
        const topUserLimit = Math.ceil(userCount[0].count * 0.2) || 1;
        
        const [topUserGames] = await pool.query(`
            SELECT SUM(game_count) as top_user_games
            FROM (
                SELECT user_id, COUNT(*) as game_count
                FROM game_records
                GROUP BY user_id
                ORDER BY game_count DESC
                LIMIT ?
            ) as top_users
        `, [topUserLimit]);
        
        const userContribution = {
            top_user_games: topUserGames[0].top_user_games || 0,
            total_games: totalGames[0].total || 0
        };
        
        // 确保即使没有数据也返回空数组而不是undefined
        res.json({
            userFrequency: userFrequency || [],
            newUserRetention: newUserRetention[0] || { retained_users: 0, total_new_users: 0 },
            userContribution
        });
    } catch (err) {
        console.error('用户价值分析API错误:', err);
        res.status(400).json({ error: err.message });
    }
});

// 获取所有分析数据（管理员专用）
app.get('/api/analytics/dashboard', auth, async (req, res) => {
    try {
        // 获取日期范围参数，默认为最近7天
        const days = parseInt(req.query.days) || 7;
        
        // 总用户数
        const [totalUsers] = await pool.query(`
            SELECT COUNT(*) as count FROM users
        `);
        
        // 总游戏次数
        const [totalGames] = await pool.query(`
            SELECT COUNT(*) as count FROM game_records
        `);
        
        // 最近n天活跃用户数（有游戏记录的用户）
        const [activeUsers] = await pool.query(`
            SELECT COUNT(DISTINCT user_id) as count 
            FROM game_records 
            WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
        `, [days]);
        
        // 最近n天新增用户
        const [newUsers] = await pool.query(`
            SELECT COUNT(*) as count 
            FROM users 
            WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
        `, [days]);
        
        // 平均分数
        const [avgScore] = await pool.query(`
            SELECT AVG(score) as avg_score 
            FROM game_records
            WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
        `, [days]);
        
        res.json({
            totalUsers: totalUsers[0].count,
            totalGames: totalGames[0].count,
            activeUsers: activeUsers[0].count,
            newUsers: newUsers[0].count,
            avgScore: avgScore[0].avg_score
        });
    } catch (err) {
        console.error('仪表盘API错误:', err);
        res.status(400).json({ error: err.message });
    }
});

// 启动服务器
app.listen(PORT, '0.0.0.0', () => {
    console.log(`服务器运行在 http://localhost:${PORT}`);
    console.log(`局域网访问地址: http://10.35.66.129:${PORT}`);
});
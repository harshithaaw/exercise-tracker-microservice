// index.js
const express = require('express')
const mongoose = require('mongoose')
const cors = require('cors')
require('dotenv').config()

const app = express()
const PORT = process.env.PORT || 3000

app.use(cors())
app.use(express.urlencoded({ extended: false })) // FCC posts form data
app.use(express.json())
app.use(express.static('public'))

// Mongoose schemas (defined regardless)
const userSchema = new mongoose.Schema({ username: { type: String, required: true } })
const exerciseSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  description: { type: String, required: true },
  duration: { type: Number, required: true },
  date: { type: Date, required: true }
})
const User = mongoose.model('User', userSchema)
const Exercise = mongoose.model('Exercise', exerciseSchema)

// In-memory fallback (used only if DB not available)
const mem = { users: [], exercises: [], nextId: 1 }
function memNewUser(username) {
  const _id = 'mem' + (mem.nextId++)
  mem.users.push({ _id, username })
  return { username, _id }
}
function memFindUserById(id) { return mem.users.find(u => u._id === id) }
function memAddExercise(userId, description, duration, date) {
  const ex = { userId, description, duration, date }
  mem.exercises.push(ex)
  return ex
}
function memGetExercises(userId, from, to, limit) {
  let exs = mem.exercises.filter(e => e.userId === userId)
  if (from) exs = exs.filter(e => new Date(e.date) >= new Date(from))
  if (to) exs = exs.filter(e => new Date(e.date) <= new Date(to))
  if (limit) exs = exs.slice(0, Number(limit))
  return exs
}

let dbAvailable = false

// Try to connect to MongoDB ( Atlas if MONGO_URI provided )
const uri = process.env.MONGO_URI || ''
if (uri) {
  mongoose.connect(uri, { useNewUrlParser: true, useUnifiedTopology: true })
    .then(() => {
      dbAvailable = true
      console.log('MongoDB connected')
    })
    .catch(err => {
      dbAvailable = false
      console.error('MongoDB error (falling back to memory):', err.message)
    })
} else {
  console.log('No MONGO_URI provided — using in-memory store')
}

/* ---------- ROUTES ---------- */

// Serve homepage
app.get('/', (req, res) => res.sendFile(__dirname + '/views/index.html'))

// POST /api/users -> create user { username, _id }
app.post('/api/users', async (req, res) => {
  const username = req.body.username
  if (!username) return res.status(400).json({ error: 'username required' })

  if (dbAvailable) {
    try {
      const u = await new User({ username }).save()
      return res.json({ username: u.username, _id: u._id.toString() })
    } catch (err) {
      console.error(err)
      return res.status(500).json({ error: 'server error' })
    }
  }

  // memory fallback
  const user = memNewUser(username)
  return res.json(user)
})

// GET /api/users -> [ { username, _id }, ... ]
app.get('/api/users', async (req, res) => {
  if (dbAvailable) {
    try {
      const users = await User.find({}).select('_id username').lean()
      return res.json(users.map(u => ({ username: u.username, _id: u._id.toString() })))
    } catch (err) {
      console.error(err)
      return res.status(500).json({ error: 'server error' })
    }
  }
  return res.json(mem.users.map(u => ({ username: u.username, _id: u._id })))
})

// POST /api/users/:_id/exercises
// form fields: description, duration, date(optional)
app.post('/api/users/:_id/exercises', async (req, res) => {
  const { description, duration, date } = req.body
  const userId = req.params._id

  if (!description || !duration) return res.status(400).json({ error: 'description and duration required' })

  // parse duration to number
  const dur = Number(duration)
  if (isNaN(dur)) return res.status(400).json({ error: 'duration must be a number' })

  // date handling: if invalid or absent => today
  let d = date ? new Date(date) : new Date()
  if (isNaN(d.getTime())) d = new Date()

  if (dbAvailable) {
    try {
      const user = await User.findById(userId).lean()
      if (!user) return res.status(404).json({ error: 'user not found' })

      const ex = await new Exercise({
        userId: user._id.toString(),
        description,
        duration: dur,
        date: d
      }).save()

      return res.json({
        username: user.username,
        description: ex.description,
        duration: ex.duration,
        date: ex.date.toDateString(),
        _id: user._id.toString()
      })
    } catch (err) {
      console.error(err)
      return res.status(500).json({ error: 'server error' })
    }
  }

  // memory fallback
  const user = memFindUserById(userId)
  if (!user) return res.status(404).json({ error: 'user not found' })
  const ex = memAddExercise(userId, description, dur, d)
  return res.json({
    username: user.username,
    description: ex.description,
    duration: ex.duration,
    date: new Date(ex.date).toDateString(),
    _id: user._id
  })
})

// GET /api/users/:_id/logs?from=YYYY-MM-DD&to=YYYY-MM-DD&limit=N
app.get('/api/users/:_id/logs', async (req, res) => {
  const userId = req.params._id
  const { from, to, limit } = req.query

  if (dbAvailable) {
    try {
      const user = await User.findById(userId).lean()
      if (!user) return res.status(404).json({ error: 'user not found' })

      const filter = { userId: user._id.toString() }
      if (from || to) filter.date = {}
      if (from) filter.date.$gte = new Date(from)
      if (to) filter.date.$lte = new Date(to)

      let q = Exercise.find(filter).select('description duration date -_id').sort({ date: 1 })
      if (limit) q = q.limit(Number(limit))

      const exercises = await q.lean()
      const logArr = exercises.map(e => ({
        description: e.description,
        duration: e.duration,
        date: new Date(e.date).toDateString()
      }))

      return res.json({
        username: user.username,
        count: logArr.length,
        _id: user._id.toString(),
        log: logArr
      })
    } catch (err) {
      console.error(err)
      return res.status(500).json({ error: 'server error' })
    }
  }

  // memory fallback
  const user = memFindUserById(userId)
  if (!user) return res.status(404).json({ error: 'user not found' })
  const exercises = memGetExercises(userId, from, to, limit)
  const logArr = exercises.map(e => ({
    description: e.description,
    duration: e.duration,
    date: new Date(e.date).toDateString()
  }))
  return res.json({ username: user.username, count: logArr.length, _id: user._id, log: logArr })
})

/* Start server */
app.listen(PORT, () => {
  console.log('Server listening on port', PORT)
})

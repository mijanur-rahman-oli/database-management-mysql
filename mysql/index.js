import express from 'express'
import cors from 'cors'
import mysql from 'mysql2/promise'
// import admin from 'firebase-admin'
import dotenv from 'dotenv'
// import { readFile } from 'fs/promises'

dotenv.config()

const app = express()
const port = process.env.PORT || 3000

app.use(cors())
app.use(express.json())

// MySQL connection pool
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
})

const verifyToken = async (req, res, next) => {
  // TEMPORARILY DISABLED FOR TESTING - REMOVE THIS IN PRODUCTION
  console.warn('⚠️ Authentication is disabled for testing!')
  next()
  return
  
}

async function initializeDatabase() {
  try {
    const connection = await pool.getConnection()
    
    // Create vehicles table
    await connection.query(`
      CREATE TABLE IF NOT EXISTS vehicles (
        id INT AUTO_INCREMENT PRIMARY KEY,
        vehicleName VARCHAR(255) NOT NULL,
        userEmail VARCHAR(255) NOT NULL,
        imageUrl VARCHAR(500),
        description TEXT,
        pricePerDay DECIMAL(10, 2),
        availabilityStatus ENUM('available', 'unavailable') DEFAULT 'available',
        location VARCHAR(255),
        vehicleType VARCHAR(100),
        seatingCapacity INT,
        features JSON,
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_userEmail (userEmail),
        INDEX idx_vehicleName (vehicleName),
        INDEX idx_createdAt (createdAt)
      )
    `)

    // Create bookings table
    await connection.query(`
      CREATE TABLE IF NOT EXISTS bookings (
        id INT AUTO_INCREMENT PRIMARY KEY,
        vehicleId INT NOT NULL,
        bookedBy VARCHAR(255) NOT NULL,
        vehicleName VARCHAR(255),
        startDate DATE,
        endDate DATE,
        totalPrice DECIMAL(10, 2),
        status ENUM('pending', 'confirmed', 'cancelled', 'completed') DEFAULT 'pending',
        contactInfo JSON,
        createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (vehicleId) REFERENCES vehicles(id) ON DELETE CASCADE,
        INDEX idx_bookedBy (bookedBy),
        INDEX idx_vehicleId (vehicleId),
        INDEX idx_createdAt (createdAt)
      )
    `)

    connection.release()
    console.log("Database tables initialized successfully!")
  } catch (error) {
    console.error("Database initialization error:", error)
  }
}

async function run() {
  try {
    await initializeDatabase()

    // Helper function to map database fields to frontend format
    const mapVehicleFields = (vehicle) => ({
      ...vehicle,
      coverImage: vehicle.imageUrl,
      owner: vehicle.userEmail,
      availability: vehicle.availabilityStatus,
      category: vehicle.vehicleType
    })

    // Get all vehicles
    app.get("/vehicles", async (req, res) => {
      try {
        const [rows] = await pool.query('SELECT * FROM vehicles')
        const mappedRows = rows.map(mapVehicleFields)
        res.send(mappedRows)
      } catch (error) {
        res.status(500).send({ error: error.message })
      }
    })

    // Get single vehicle
    app.get("/vehicles/:id", verifyToken, async (req, res) => {
      try {
        const { id } = req.params
        const [rows] = await pool.query('SELECT * FROM vehicles WHERE id = ?', [id])
        
        if (rows.length === 0) {
          return res.status(404).send({ success: false, message: "Vehicle not found" })
        }

        res.send({
          success: true,
          result: mapVehicleFields(rows[0]),
        })
      } catch (error) {
        res.status(500).send({ error: error.message })
      }
    })

    // Create vehicle
    app.post("/vehicles", async (req, res) => {
      try {
        const data = req.body
        const [result] = await pool.query(
          `INSERT INTO vehicles (vehicleName, userEmail, imageUrl, description, pricePerDay, 
           availabilityStatus, location, vehicleType, seatingCapacity, features) 
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            data.vehicleName,
            data.userEmail,
            data.imageUrl,
            data.description,
            data.pricePerDay,
            data.availabilityStatus || 'available',
            data.location,
            data.vehicleType,
            data.seatingCapacity,
            JSON.stringify(data.features)
          ]
        )

        res.send({
          success: true,
          result: { insertId: result.insertId },
        })
      } catch (error) {
        res.status(500).send({ error: error.message })
      }
    })

    // Update vehicle
    app.put("/vehicles/:id", verifyToken, async (req, res) => {
      try {
        const { id } = req.params
        const data = req.body
        
        const fields = []
        const values = []
        
        Object.keys(data).forEach(key => {
          if (key === 'features') {
            fields.push(`${key} = ?`)
            values.push(JSON.stringify(data[key]))
          } else {
            fields.push(`${key} = ?`)
            values.push(data[key])
          }
        })
        
        values.push(id)
        
        const [result] = await pool.query(
          `UPDATE vehicles SET ${fields.join(', ')} WHERE id = ?`,
          values
        )

        res.send({
          success: true,
          result,
        })
      } catch (error) {
        res.status(500).send({ error: error.message })
      }
    })

    // Delete vehicle
    app.delete("/vehicles/:id", async (req, res) => {
      try {
        const { id } = req.params
        const [result] = await pool.query('DELETE FROM vehicles WHERE id = ?', [id])

        res.send({
          success: true,
          result,
        })
      } catch (error) {
        res.status(500).send({ error: error.message })
      }
    })

    // Get latest vehicles
    app.get("/latest-vehicles", async (req, res) => {
      try {
        const [rows] = await pool.query(
          'SELECT * FROM vehicles ORDER BY createdAt DESC LIMIT 6'
        )
        const mappedRows = rows.map(mapVehicleFields)
        res.send(mappedRows)
      } catch (error) {
        res.status(500).send({ error: error.message })
      }
    })

    // Get user's vehicles
    app.get("/my-vehicles", verifyToken, async (req, res) => {
      try {
        const email = req.query.email
        const [rows] = await pool.query(
          'SELECT * FROM vehicles WHERE userEmail = ?',
          [email]
        )
        const mappedRows = rows.map(mapVehicleFields)
        res.send({
          success: true,
          vehicles: mappedRows
        })
      } catch (error) {
        res.status(500).send({ error: error.message })
      }
    })

    // Search vehicles
    app.get("/search", async (req, res) => {
      try {
        const search_text = req.query.search

        if (!search_text) {
          return res.status(400).send({ error: "Search parameter is required" })
        }

        const [rows] = await pool.query(
          'SELECT * FROM vehicles WHERE vehicleName LIKE ?',
          [`%${search_text}%`]
        )
        const mappedRows = rows.map(mapVehicleFields)
        res.send(mappedRows)
      } catch (error) {
        console.error("Search error:", error)
        res.status(500).send({ error: error.message })
      }
    })

    // Create booking
    app.post("/bookings", verifyToken, async (req, res) => {
      try {
        const bookingData = req.body
        const [result] = await pool.query(
          `INSERT INTO bookings (vehicleId, bookedBy, vehicleName, startDate, endDate, 
           totalPrice, status, contactInfo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            bookingData.vehicleId,
            bookingData.bookedBy,
            bookingData.vehicleName,
            bookingData.startDate,
            bookingData.endDate,
            bookingData.totalPrice,
            bookingData.status || 'pending',
            JSON.stringify(bookingData.contactInfo)
          ]
        )

        res.send({
          success: true,
          insertedId: result.insertId,
          message: "Booking created successfully"
        })
      } catch (error) {
        console.error("Booking error:", error)
        res.status(500).send({
          success: false,
          error: error.message
        })
      }
    })

    // Get user's bookings
    app.get("/my-bookings", verifyToken, async (req, res) => {
      try {
        const email = req.query.email

        if (!email) {
          return res.status(400).send({ error: "Email parameter is required" })
        }

        const [rows] = await pool.query(
          'SELECT * FROM bookings WHERE bookedBy = ? ORDER BY createdAt DESC',
          [email]
        )

        res.send({
          success: true,
          bookings: rows
        })
      } catch (error) {
        console.error("Fetch bookings error:", error)
        res.status(500).send({ error: error.message })
      }
    })

    // Get all bookings
    app.get("/bookings", verifyToken, async (req, res) => {
      try {
        const [rows] = await pool.query(
          'SELECT * FROM bookings ORDER BY createdAt DESC'
        )

        res.send({
          success: true,
          bookings: rows
        })
      } catch (error) {
        console.error("Fetch all bookings error:", error)
        res.status(500).send({ error: error.message })
      }
    })

    // Update booking status
    app.patch("/bookings/:id", verifyToken, async (req, res) => {
      try {
        const { id } = req.params
        const { status } = req.body

        const [result] = await pool.query(
          'UPDATE bookings SET status = ? WHERE id = ?',
          [status, id]
        )

        res.send({
          success: true,
          result,
          message: "Booking status updated successfully"
        })
      } catch (error) {
        console.error("Update booking error:", error)
        res.status(500).send({ error: error.message })
      }
    })

    // Delete booking
    app.delete("/bookings/:id", verifyToken, async (req, res) => {
      try {
        const { id } = req.params
        const [result] = await pool.query('DELETE FROM bookings WHERE id = ?', [id])

        res.send({
          success: true,
          result,
          message: "Booking deleted successfully"
        })
      } catch (error) {
        console.error("Delete booking error:", error)
        res.status(500).send({ error: error.message })
      }
    })

    console.log("Successfully connected to MySQL!")
  } catch (error) {
    console.error("Server initialization error:", error)
  }
}

run().catch(console.dir)

app.get('/', (req, res) => {
  res.send("server is running fine!!")
})

app.listen(port, () => {
  console.log(`Server is listening on port ${port}`)
})
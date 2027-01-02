
import jwt from "jsonwebtoken";
import { pool } from "./db.js";

export function makeToken(user) {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured.");
  }

  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role
    },
    process.env.JWT_SECRET,
    { expiresIn: "7d" }
  );
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : "";

  try {
    if (!token) {
      throw new Error("Missing token");
    }

    if (!process.env.JWT_SECRET) {
      throw new Error("JWT_SECRET is not configured.");
    }

    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({
      error: "Please log in to continue."
    });
  }
}

// Verify the administrator's CURRENT database role.
// Never rely only on the role stored in the JWT.
export async function requireAdmin(req, res, next) {
  try {
    if (!req.user?.id) {
      return res.status(401).json({
        error: "Please log in to continue."
      });
    }

    const result = await pool.query(
      "SELECT id, email, role FROM users WHERE id=$1",
      [req.user.id]
    );

    const currentUser = result.rows[0];

    if (!currentUser || currentUser.role !== "admin") {
      return res.status(403).json({
        error: "Administrator access required."
      });
    }

    req.admin = currentUser;
    next();
  } catch (error) {
    console.error("Admin verification:", error);

    res.status(500).json({
      error: "Could not verify administrator access."
    });
  }
}

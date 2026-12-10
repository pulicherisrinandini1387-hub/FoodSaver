import hashlib
import hmac
import math
import os
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import date, datetime, timedelta

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from flask_apscheduler import APScheduler
from flask_cors import CORS
from flask_jwt_extended import (
    JWTManager,
    create_access_token,
    get_jwt,
    get_jwt_identity,
    jwt_required,
)
from flask_mail import Mail, Message
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import event, func, inspect, text
from sqlalchemy.engine import Engine
from werkzeug.exceptions import HTTPException
from werkzeug.security import check_password_hash, generate_password_hash

BASE_DIR = os.path.abspath(os.path.dirname(__file__))
INSTANCE_DIR = os.path.join(BASE_DIR, "instance")
os.makedirs(INSTANCE_DIR, exist_ok=True)

load_dotenv(os.path.join(BASE_DIR, ".env"))

app = Flask(__name__, instance_path=INSTANCE_DIR)

# Database configuration (anchored to FoodSaver/instance/foodsaver.db)
default_db_path = os.path.join(INSTANCE_DIR, "foodsaver.db")
app.config["SQLALCHEMY_DATABASE_URI"] = os.getenv("DATABASE_URL") or f"sqlite:///{default_db_path}"
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False

# JWT configuration — never fall back to a predictable hardcoded string
jwt_secret = os.getenv("JWT_SECRET_KEY", "").strip()
weak_placeholders = {
    "",
    "change-this-secret-key-in-env",
    "your_own_long_random_secret_key",
    "replace-with-at-least-32-random-bytes",
}
if jwt_secret in weak_placeholders or len(jwt_secret) < 32:
    jwt_secret = secrets.token_hex(32)
    print("WARNING: JWT_SECRET_KEY missing or weak; generated ephemeral key for this process.")

app.config["JWT_SECRET_KEY"] = jwt_secret
app.config["JWT_ACCESS_TOKEN_EXPIRES"] = timedelta(hours=12)

# Email configuration
app.config["MAIL_SERVER"] = os.getenv("MAIL_SERVER", "smtp.gmail.com")
app.config["MAIL_PORT"] = int(os.getenv("MAIL_PORT", "587"))
app.config["MAIL_USE_TLS"] = os.getenv("MAIL_USE_TLS", "true").lower() == "true"
app.config["MAIL_USERNAME"] = os.getenv("MAIL_USERNAME")
app.config["MAIL_PASSWORD"] = os.getenv("MAIL_PASSWORD")
app.config["MAIL_DEFAULT_SENDER"] = os.getenv("MAIL_DEFAULT_SENDER") or os.getenv("MAIL_USERNAME")

# CORS configuration
raw_origins = os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
allowed_origins = [origin.strip() for origin in raw_origins.split(",") if origin.strip()]
CORS(
    app,
    resources={r"/api/*": {"origins": allowed_origins}},
    allow_headers=["Content-Type", "Authorization"],
    methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
)

db = SQLAlchemy(app)
mail = Mail(app)
jwt = JWTManager(app)

EMAIL_REGEX = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$")
RESET_CODE_TTL_MINUTES = 15
RESET_CODE_MAX_ATTEMPTS = 5

# Lightweight thread-safe in-memory sliding-window rate limiter
_rate_lock = threading.Lock()
_rate_buckets = defaultdict(deque)


@event.listens_for(Engine, "connect")
def _set_sqlite_pragma(dbapi_connection, connection_record):
    if dbapi_connection.__class__.__module__.startswith("sqlite3"):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()


# ==========================================
# DATABASE MODELS
# ==========================================

class User(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(100), nullable=False)
    email = db.Column(db.String(120), unique=True, nullable=False, index=True)
    password_hash = db.Column(db.String(255), nullable=False)
    token_version = db.Column(db.Integer, nullable=False, default=0)
    created_at = db.Column(db.DateTime, default=datetime.now)

    def set_password(self, password):
        self.password_hash = generate_password_hash(password)

    def check_password(self, password):
        return check_password_hash(self.password_hash, password)


class Product(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    # Nullable for compatibility with products already stored in older databases.
    user_id = db.Column(db.Integer, db.ForeignKey("user.id"), nullable=True, index=True)
    name = db.Column(db.String(100), nullable=False)
    category = db.Column(db.String(50))
    quantity = db.Column(db.Float, nullable=False)
    purchase_date = db.Column(db.Date, nullable=False)
    expiry_date = db.Column(db.Date, nullable=False)
    status = db.Column(db.String(30), default="active")
    reminders = db.relationship(
        "ReminderLog",
        backref="product",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class ReminderLog(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    product_id = db.Column(
        db.Integer,
        db.ForeignKey("product.id", ondelete="CASCADE"),
        nullable=False,
    )
    reminder_key = db.Column(db.String(100), nullable=False)

    __table_args__ = (
        db.UniqueConstraint("product_id", "reminder_key", name="unique_product_reminder"),
    )


class WasteRecord(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    # Nullable for compatibility with waste history already stored in older databases.
    user_id = db.Column(db.Integer, db.ForeignKey("user.id"), nullable=True, index=True)
    # No product foreign key: history remains after a product is deleted.
    product_id = db.Column(db.Integer, nullable=True)
    product_name = db.Column(db.String(100), nullable=False)
    category = db.Column(db.String(50))
    quantity = db.Column(db.Float, nullable=False)
    estimated_value = db.Column(db.Float, default=0)
    reason = db.Column(db.String(200), default="Expired")
    wasted_at = db.Column(db.DateTime, default=datetime.now)


class PasswordResetToken(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(
        db.Integer,
        db.ForeignKey("user.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    code_hash = db.Column(db.String(64), nullable=False)
    expires_at = db.Column(db.DateTime, nullable=False)
    used_at = db.Column(db.DateTime, nullable=True)
    attempts = db.Column(db.Integer, nullable=False, default=0)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.now)


# ==========================================
# SCHEMA MIGRATION & SECURITY HELPERS
# ==========================================

def ensure_schema():
    """Safely create missing tables, columns and indexes without altering existing data."""
    db.create_all()
    inspector = inspect(db.engine)
    tables = set(inspector.get_table_names())

    for table_name in ("product", "waste_record"):
        if table_name in tables:
            columns = {col["name"] for col in inspector.get_columns(table_name)}
            if "user_id" not in columns:
                db.session.execute(text(f"ALTER TABLE {table_name} ADD COLUMN user_id INTEGER"))
            db.session.execute(
                text(f"CREATE INDEX IF NOT EXISTS ix_{table_name}_user_id ON {table_name} (user_id)")
            )

    if "user" in tables:
        user_columns = {col["name"] for col in inspector.get_columns("user")}
        if "token_version" not in user_columns:
            db.session.execute(
                text("ALTER TABLE user ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0")
            )

    db.session.commit()


def is_rate_limited(bucket, key, limit, window_seconds):
    if app.config.get("TESTING") and not app.config.get("ENABLE_RATE_LIMIT_IN_TESTS"):
        return False
    now = time.monotonic()
    cutoff = now - window_seconds
    composite = f"{bucket}:{key}"
    with _rate_lock:
        dq = _rate_buckets[composite]
        while dq and dq[0] <= cutoff:
            dq.popleft()
        if len(dq) >= limit:
            return True
        dq.append(now)
    return False


def client_ip():
    return request.remote_addr or "unknown"


def get_json_body():
    data = request.get_json(silent=True)
    if data is None or not isinstance(data, dict):
        return None
    return data


def validate_email(email):
    return bool(email) and len(email) <= 120 and bool(EMAIL_REGEX.match(email))


def validate_password(password):
    if not isinstance(password, str) or not password.strip():
        return "Password is required."
    if len(password) < 8 or len(password) > 128:
        return "Password must be between 8 and 128 characters."
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        return "Password must include at least one letter and one number."
    return None


def parse_finite_float(raw_value):
    if isinstance(raw_value, bool):
        raise ValueError("Boolean is not a valid number")
    value = float(raw_value)
    if not math.isfinite(value):
        raise ValueError("Non-finite float")
    return value


def hash_reset_code(user_id, code):
    secret = app.config["JWT_SECRET_KEY"].encode("utf-8")
    payload = f"{user_id}:{code}".encode("utf-8")
    return hmac.new(secret, payload, hashlib.sha256).hexdigest()


def issue_access_token(user, remember_me=False):
    expires_delta = timedelta(days=7) if remember_me else timedelta(hours=12)
    return create_access_token(
        identity=str(user.id),
        expires_delta=expires_delta,
        additional_claims={"tv": int(user.token_version or 0)},
    )


def get_current_user():
    identity = get_jwt_identity()
    try:
        user_id = int(identity)
    except (TypeError, ValueError):
        return None
    user = db.session.get(User, user_id)
    if user is None:
        return None
    token_tv = get_jwt().get("tv", 0)
    if int(token_tv) != int(user.token_version or 0):
        return None
    return user


def require_current_user():
    user = get_current_user()
    if user is None:
        return None, (jsonify({"error": "Session expired or invalid. Please log in again."}), 401)
    return user, None


def owned_product_or_404(product_id, user):
    product = Product.query.filter_by(id=product_id, user_id=user.id).first()
    if product is None:
        return None, (jsonify({"error": "Product not found"}), 404)
    return product, None


@app.after_request
def apply_security_headers(response):
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    if request.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


@app.errorhandler(HTTPException)
def handle_http_exception(error):
    if request.path.startswith("/api/"):
        return jsonify({"error": error.description or "Request error"}), error.code
    return error


@app.errorhandler(Exception)
def handle_unexpected_exception(error):
    db.session.rollback()
    app.logger.exception("Unhandled server error: %s", error)
    return jsonify({"error": "An unexpected server error occurred."}), 500


@jwt.unauthorized_loader
def missing_token_callback(reason):
    return jsonify({"error": "Authentication required. Please log in."}), 401


@jwt.invalid_token_loader
def invalid_token_callback(reason):
    return jsonify({"error": "Invalid authentication token. Please log in again."}), 401


@jwt.expired_token_loader
def expired_token_callback(jwt_header, jwt_payload):
    return jsonify({"error": "Your session has expired. Please log in again."}), 401


# ==========================================
# HOME ROUTE
# ==========================================

@app.route("/")
def home():
    return jsonify({"message": "Welcome to FoodSaver API!", "status": "Running"})


# ==========================================
# AUTHENTICATION & PASSWORD MANAGEMENT
# ==========================================

@app.route("/api/auth/register", methods=["POST"])
def register():
    if is_rate_limited("register_ip", client_ip(), limit=8, window_seconds=900):
        return jsonify({"error": "Too many registration attempts. Please try again later."}), 429

    data = get_json_body()
    if data is None:
        return jsonify({"error": "Invalid JSON request body."}), 400

    name = str(data.get("name", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    password = data.get("password", "")

    if not name or not email or not password:
        return jsonify({"error": "Name, email and password are required."}), 400
    if len(name) > 100:
        return jsonify({"error": "Name must be 100 characters or fewer."}), 400
    if not validate_email(email):
        return jsonify({"error": "Please enter a valid email address."}), 400

    pw_error = validate_password(password)
    if pw_error:
        return jsonify({"error": pw_error}), 400

    if User.query.filter_by(email=email).first():
        return jsonify({"error": "An account with this email already exists."}), 409

    user = User(name=name, email=email)
    user.set_password(password)
    db.session.add(user)
    db.session.commit()

    # One-time compatibility: assign pre-login inventory/history to the first account.
    if User.query.count() == 1:
        Product.query.filter(Product.user_id.is_(None)).update({"user_id": user.id})
        WasteRecord.query.filter(WasteRecord.user_id.is_(None)).update({"user_id": user.id})
        db.session.commit()

    token = issue_access_token(user)
    return jsonify({
        "message": "Account created successfully!",
        "access_token": token,
        "user": {"id": user.id, "name": user.name, "email": user.email},
    }), 201


@app.route("/api/auth/login", methods=["POST"])
def login():
    data = get_json_body()
    if data is None:
        return jsonify({"error": "Invalid JSON request body."}), 400

    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))
    remember_me = bool(data.get("remember_me", False))

    if is_rate_limited("login_ip", client_ip(), limit=20, window_seconds=900) or (
        email and is_rate_limited("login_email", email, limit=10, window_seconds=900)
    ):
        return jsonify({"error": "Too many login attempts. Please wait 15 minutes and try again."}), 429

    if not email or not password:
        return jsonify({"error": "Email and password are required."}), 400

    user = User.query.filter_by(email=email).first()
    if user is None or not user.check_password(password):
        return jsonify({"error": "Incorrect email or password."}), 401

    token = issue_access_token(user, remember_me=remember_me)
    return jsonify({
        "message": "Login successful!",
        "access_token": token,
        "remember_me": remember_me,
        "user": {"id": user.id, "name": user.name, "email": user.email},
    })


@app.route("/api/auth/me", methods=["GET"])
@jwt_required()
def get_me():
    user, auth_error = require_current_user()
    if auth_error:
        return auth_error
    return jsonify({"id": user.id, "name": user.name, "email": user.email})


@app.route("/api/auth/forgot-password", methods=["POST"])
def forgot_password():
    data = get_json_body()
    if data is None:
        return jsonify({"error": "Invalid JSON request body."}), 400

    email = str(data.get("email", "")).strip().lower()
    if not validate_email(email):
        return jsonify({"error": "Please enter a valid email address."}), 400

    if is_rate_limited("forgot_ip", client_ip(), limit=10, window_seconds=900) or is_rate_limited(
        "forgot_email", email, limit=3, window_seconds=900
    ):
        return jsonify({"error": "Too many reset requests. Please wait a few minutes before trying again."}), 429

    generic_response = {
        "message": (
            "If an account exists for that email address, a 6-digit reset code has been sent. "
            f"It expires in {RESET_CODE_TTL_MINUTES} minutes."
        )
    }

    user = User.query.filter_by(email=email).first()
    if user is None:
        return jsonify(generic_response), 200

    if not app.config["MAIL_USERNAME"] or not app.config["MAIL_PASSWORD"]:
        return jsonify({"error": "Password reset email service is not configured."}), 503

    now = datetime.now()
    latest_token = (
        PasswordResetToken.query.filter(PasswordResetToken.user_id == user.id)
        .order_by(PasswordResetToken.created_at.desc())
        .first()
    )
    if (
        not app.config.get("TESTING")
        and latest_token is not None
        and latest_token.created_at is not None
        and (now - latest_token.created_at).total_seconds() < 60
    ):
        return jsonify({"error": "Please wait 60 seconds before requesting another reset code."}), 429

    PasswordResetToken.query.filter(
        PasswordResetToken.user_id == user.id,
        PasswordResetToken.used_at.is_(None),
    ).update({"used_at": now})

    code = f"{secrets.randbelow(1000000):06d}"
    reset_entry = PasswordResetToken(
        user_id=user.id,
        code_hash=hash_reset_code(user.id, code),
        expires_at=now + timedelta(minutes=RESET_CODE_TTL_MINUTES),
    )
    db.session.add(reset_entry)
    db.session.flush()

    try:
        msg = Message(
            subject="FoodSaver Password Reset Code",
            recipients=[user.email],
            body=(
                f"Hello {user.name},\n\n"
                f"Your FoodSaver password reset code is: {code}\n\n"
                f"This single-use code expires in {RESET_CODE_TTL_MINUTES} minutes.\n"
                "If you did not request a password reset, you can safely ignore this email."
            ),
        )
        mail.send(msg)
        db.session.commit()
    except Exception as error:
        db.session.rollback()
        app.logger.error("Failed to send password reset email: %s", error)
        return jsonify({"error": "Unable to send reset email right now. Please try again shortly."}), 503

    return jsonify(generic_response), 200


@app.route("/api/auth/verify-reset-code", methods=["POST"])
def verify_reset_code():
    if is_rate_limited("verify_reset_ip", client_ip(), limit=15, window_seconds=900):
        return jsonify({"error": "Too many verification attempts. Please try again later."}), 429

    data = get_json_body()
    if data is None:
        return jsonify({"error": "Invalid JSON request body."}), 400

    email = str(data.get("email", "")).strip().lower()
    code = re.sub(r"\s+", "", str(data.get("code", "")))

    if not validate_email(email):
        return jsonify({"error": "Please enter a valid email address."}), 400
    if not re.fullmatch(r"\d{6}", code):
        return jsonify({"error": "Please enter the 6-digit reset code from your email."}), 400

    user = User.query.filter_by(email=email).first()
    if user is None:
        return jsonify({"error": "Invalid or expired reset code."}), 400

    token_entry = (
        PasswordResetToken.query.filter(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used_at.is_(None),
        )
        .order_by(PasswordResetToken.created_at.desc())
        .first()
    )

    now = datetime.now()
    if token_entry is None or token_entry.expires_at < now or token_entry.attempts >= RESET_CODE_MAX_ATTEMPTS:
        if token_entry is not None and token_entry.used_at is None:
            token_entry.used_at = now
            db.session.commit()
        return jsonify({"error": "Invalid or expired reset code. Please request a new one."}), 400

    expected_hash = hash_reset_code(user.id, code)
    if not hmac.compare_digest(expected_hash, token_entry.code_hash):
        token_entry.attempts += 1
        if token_entry.attempts >= RESET_CODE_MAX_ATTEMPTS:
            token_entry.used_at = now
            db.session.commit()
            return jsonify({"error": "Too many invalid attempts. Please request a new reset code."}), 400
        db.session.commit()
        return jsonify({"error": "Invalid or expired reset code."}), 400

    remaining_seconds = max(0, int((token_entry.expires_at - now).total_seconds()))
    return jsonify({
        "valid": True,
        "message": "Reset code verified. You can now set a new password.",
        "expires_in_seconds": remaining_seconds,
    }), 200


@app.route("/api/auth/reset-password", methods=["POST"])
def reset_password():
    if is_rate_limited("reset_ip", client_ip(), limit=15, window_seconds=900):
        return jsonify({"error": "Too many password reset attempts. Please try again later."}), 429

    data = get_json_body()
    if data is None:
        return jsonify({"error": "Invalid JSON request body."}), 400

    email = str(data.get("email", "")).strip().lower()
    code = re.sub(r"\s+", "", str(data.get("code", "")))
    new_password = data.get("new_password", "")

    if not validate_email(email):
        return jsonify({"error": "Please enter a valid email address."}), 400
    if not re.fullmatch(r"\d{6}", code):
        return jsonify({"error": "Please enter the 6-digit reset code from your email."}), 400

    pw_error = validate_password(new_password)
    if pw_error:
        return jsonify({"error": pw_error}), 400

    user = User.query.filter_by(email=email).first()
    if user is None:
        return jsonify({"error": "Invalid or expired reset code."}), 400

    token_entry = (
        PasswordResetToken.query.filter(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.used_at.is_(None),
        )
        .order_by(PasswordResetToken.created_at.desc())
        .first()
    )

    now = datetime.now()
    if token_entry is None or token_entry.expires_at < now or token_entry.attempts >= RESET_CODE_MAX_ATTEMPTS:
        if token_entry is not None and token_entry.used_at is None:
            token_entry.used_at = now
            db.session.commit()
        return jsonify({"error": "Invalid or expired reset code. Please request a new one."}), 400

    expected_hash = hash_reset_code(user.id, code)
    if not hmac.compare_digest(expected_hash, token_entry.code_hash):
        token_entry.attempts += 1
        if token_entry.attempts >= RESET_CODE_MAX_ATTEMPTS:
            token_entry.used_at = now
            db.session.commit()
            return jsonify({"error": "Too many invalid attempts. Please request a new reset code."}), 400
        db.session.commit()
        return jsonify({"error": "Invalid or expired reset code."}), 400

    user.set_password(new_password)
    user.token_version = int(user.token_version or 0) + 1
    token_entry.used_at = now
    db.session.commit()

    return jsonify({"message": "Password reset successfully! You can now log in with your new password."}), 200


@app.route("/api/auth/change-password", methods=["POST"])
@jwt_required()
def change_password():
    user, auth_error = require_current_user()
    if auth_error:
        return auth_error

    if is_rate_limited("change_pw_user", str(user.id), limit=10, window_seconds=900):
        return jsonify({"error": "Too many password change attempts. Please try again later."}), 429

    data = get_json_body()
    if data is None:
        return jsonify({"error": "Invalid JSON request body."}), 400

    current_password = str(data.get("current_password", ""))
    new_password = data.get("new_password", "")

    if not current_password or not new_password:
        return jsonify({"error": "Current password and new password are required."}), 400
    if not user.check_password(current_password):
        return jsonify({"error": "Current password is incorrect."}), 401

    pw_error = validate_password(new_password)
    if pw_error:
        return jsonify({"error": pw_error}), 400
    if current_password == new_password:
        return jsonify({"error": "New password must be different from your current password."}), 400

    user.set_password(new_password)
    user.token_version = int(user.token_version or 0) + 1
    db.session.commit()

    new_token = issue_access_token(user)
    return jsonify({
        "message": "Password changed successfully!",
        "access_token": new_token,
    }), 200


# ==========================================
# PRODUCT MANAGEMENT
# ==========================================

@app.route("/api/products", methods=["POST"])
@jwt_required()
def add_product():
    user, auth_error = require_current_user()
    if auth_error:
        return auth_error
    data = get_json_body()
    if data is None:
        return jsonify({"error": "Invalid JSON request body."}), 400

    try:
        name = str(data["name"]).strip()
        category = str(data.get("category") or "Other").strip() or "Other"
        quantity = parse_finite_float(data["quantity"])
        purchase_date = date.fromisoformat(str(data["purchase_date"]))
        expiry_date = date.fromisoformat(str(data["expiry_date"]))

        if not name or len(name) > 100:
            return jsonify({"error": "Product name must be between 1 and 100 characters."}), 400
        if len(category) > 50:
            return jsonify({"error": "Category must be 50 characters or fewer."}), 400
        if quantity <= 0:
            return jsonify({"error": "Quantity must be positive"}), 400
        if expiry_date < purchase_date:
            return jsonify({"error": "Expiry date cannot be before purchase date"}), 400

        product = Product(
            user_id=user.id,
            name=name,
            category=category,
            quantity=quantity,
            purchase_date=purchase_date,
            expiry_date=expiry_date,
        )
        db.session.add(product)
        db.session.commit()
        return jsonify({"message": "Product added successfully!", "id": product.id}), 201
    except (KeyError, TypeError, ValueError):
        db.session.rollback()
        return jsonify({"error": "Invalid product information"}), 400


@app.route("/api/products", methods=["GET"])
@jwt_required()
def get_products():
    user, auth_error = require_current_user()
    if auth_error:
        return auth_error

    products = Product.query.filter(
        Product.user_id == user.id,
        Product.status != "wasted",
        Product.quantity > 0,
    ).order_by(Product.expiry_date).all()

    today = date.today()
    result = []
    for product in products:
        days_left = (product.expiry_date - today).days
        result.append({
            "id": product.id,
            "name": product.name,
            "category": product.category,
            "quantity": product.quantity,
            "purchase_date": product.purchase_date.isoformat(),
            "expiry_date": product.expiry_date.isoformat(),
            "days_left": days_left,
            "status": "expired" if days_left < 0 else "expiring_soon" if days_left <= 3 else "active",
        })
    return jsonify(result)


@app.route("/api/products/<int:product_id>", methods=["DELETE"])
@jwt_required()
def delete_product(product_id):
    user, auth_error = require_current_user()
    if auth_error:
        return auth_error
    product, error = owned_product_or_404(product_id, user)
    if error:
        return error

    ReminderLog.query.filter_by(product_id=product.id).delete(synchronize_session=False)
    db.session.delete(product)
    db.session.commit()
    return jsonify({"message": "Product deleted successfully!"})


@app.route("/api/products/<int:product_id>", methods=["PUT"])
@jwt_required()
def update_product(product_id):
    user, auth_error = require_current_user()
    if auth_error:
        return auth_error
    product, error = owned_product_or_404(product_id, user)
    if error:
        return error
    data = get_json_body()
    if data is None:
        return jsonify({"error": "Invalid JSON request body."}), 400

    try:
        quantity = parse_finite_float(data["quantity"])
        purchase_date = date.fromisoformat(str(data["purchase_date"]))
        expiry_date = date.fromisoformat(str(data["expiry_date"]))
        name = str(data["name"]).strip()
        category = str(data.get("category") or "Other").strip() or "Other"

        if not name or len(name) > 100 or quantity <= 0:
            return jsonify({"error": "Valid product name (<=100 chars) and positive quantity are required."}), 400
        if len(category) > 50:
            return jsonify({"error": "Category must be 50 characters or fewer."}), 400
        if expiry_date < purchase_date:
            return jsonify({"error": "Invalid expiry date"}), 400

        product.name = name
        product.category = category
        product.quantity = quantity
        product.purchase_date = purchase_date
        product.expiry_date = expiry_date
        product.status = "active"
        db.session.commit()
        return jsonify({"message": "Product updated successfully!"})
    except (KeyError, TypeError, ValueError):
        db.session.rollback()
        return jsonify({"error": "Invalid product information"}), 400


# ==========================================
# FOOD WASTE MANAGEMENT
# ==========================================

@app.route("/api/products/<int:product_id>/waste", methods=["POST"])
@jwt_required()
def record_waste(product_id):
    user, auth_error = require_current_user()
    if auth_error:
        return auth_error
    product, error = owned_product_or_404(product_id, user)
    if error:
        return error
    if product.status == "wasted" or product.quantity <= 0:
        return jsonify({"error": "No available quantity to waste"}), 400

    data = get_json_body()
    if data is None:
        return jsonify({"error": "Invalid JSON request body."}), 400

    try:
        quantity = parse_finite_float(data["quantity"])
        estimated_value = parse_finite_float(data.get("estimated_value", 0))
        reason = str(data.get("reason", "Expired")).strip() or "Expired"
        if quantity <= 0 or quantity > product.quantity:
            return jsonify({"error": "Invalid waste quantity"}), 400
        if estimated_value < 0:
            return jsonify({"error": "Value cannot be negative"}), 400
        if len(reason) > 200:
            return jsonify({"error": "Reason must be 200 characters or fewer."}), 400

        waste = WasteRecord(
            user_id=user.id,
            product_id=product.id,
            product_name=product.name,
            category=product.category,
            quantity=quantity,
            estimated_value=estimated_value,
            reason=reason,
        )
        db.session.add(waste)
        product.quantity = round(product.quantity - quantity, 6)
        if product.quantity <= 0:
            product.quantity = 0
            product.status = "wasted"
        db.session.commit()
        return jsonify({
            "message": "Food waste recorded successfully!",
            "remaining_quantity": product.quantity,
        }), 201
    except (KeyError, TypeError, ValueError):
        db.session.rollback()
        return jsonify({"error": "Invalid waste information"}), 400


@app.route("/api/waste", methods=["GET"])
@jwt_required()
def get_waste_history():
    user, auth_error = require_current_user()
    if auth_error:
        return auth_error
    records = WasteRecord.query.filter_by(user_id=user.id).order_by(WasteRecord.wasted_at.desc()).all()
    return jsonify([{
        "id": record.id,
        "product_id": record.product_id,
        "product_name": record.product_name,
        "category": record.category,
        "quantity": record.quantity,
        "estimated_value": record.estimated_value,
        "reason": record.reason,
        "wasted_at": record.wasted_at.isoformat() if record.wasted_at else None,
    } for record in records])


@app.route("/api/waste/summary", methods=["GET"])
@jwt_required()
def get_waste_summary():
    user, auth_error = require_current_user()
    if auth_error:
        return auth_error
    total_records, total_qty, total_loss = (
        db.session.query(
            func.count(WasteRecord.id),
            func.coalesce(func.sum(WasteRecord.quantity), 0.0),
            func.coalesce(func.sum(WasteRecord.estimated_value), 0.0),
        )
        .filter(WasteRecord.user_id == user.id)
        .one()
    )
    return jsonify({
        "total_waste_records": int(total_records or 0),
        "total_wasted_quantity": round(float(total_qty or 0.0), 4),
        "total_estimated_loss": round(float(total_loss or 0.0), 2),
    })


# ==========================================
# WEBSITE EXPIRY REMINDERS
# ==========================================

@app.route("/api/reminders", methods=["GET"])
@jwt_required()
def get_reminders():
    user, auth_error = require_current_user()
    if auth_error:
        return auth_error
    products = Product.query.filter(
        Product.user_id == user.id,
        Product.status != "wasted",
        Product.quantity > 0,
    ).order_by(Product.expiry_date).all()

    today = date.today()
    reminders = []
    for product in products:
        days_left = (product.expiry_date - today).days
        if days_left <= 3:
            reminders.append({
                "id": product.id,
                "name": product.name,
                "expiry_date": product.expiry_date.isoformat(),
                "days_left": days_left,
                "status": "expired" if days_left < 0 else "expiring_soon",
            })
    return jsonify(reminders)


# ==========================================
# EMAIL REMINDER SYSTEM
# ==========================================

def send_reminder_email(product, days_left, receiver):
    if not app.config["MAIL_USERNAME"] or not app.config["MAIL_PASSWORD"] or not receiver:
        print("Email configuration is incomplete for this reminder.")
        return False

    if days_left < 0:
        subject = f"FoodSaver Alert: {product.name} has expired"
        message = (
            f"Your product {product.name} has expired.\n"
            f"Expiry date: {product.expiry_date}\n"
            "Please check your inventory."
        )
        reminder_key = f"expired-{product.expiry_date.isoformat()}"
    else:
        timing = "expires today" if days_left == 0 else f"expires in {days_left} days"
        subject = f"FoodSaver Alert: {product.name} expiry reminder"
        message = (
            f"Your product {product.name} {timing}.\n"
            f"Expiry date: {product.expiry_date}\n"
            "Please use it before it expires."
        )
        reminder_key = f"expiring-{product.expiry_date.isoformat()}-{date.today().isoformat()}"

    existing = ReminderLog.query.filter_by(product_id=product.id, reminder_key=reminder_key).first()
    if existing:
        return False

    try:
        email = Message(subject=subject, recipients=[receiver], body=message)
        mail.send(email)
        db.session.add(ReminderLog(product_id=product.id, reminder_key=reminder_key))
        db.session.commit()
        print(f"Reminder email sent for {product.name}")
        return True
    except Exception as error:
        db.session.rollback()
        print(f"Email error for {product.name}: {error}")
        return False


def check_expiry_reminders(user_id=None):
    with app.app_context():
        users = User.query.filter_by(id=user_id).all() if user_id is not None else User.query.all()
        today = date.today()
        for user in users:
            products = Product.query.filter(
                Product.user_id == user.id,
                Product.status != "wasted",
                Product.quantity > 0,
            ).all()
            for product in products:
                days_left = (product.expiry_date - today).days
                if days_left <= 3:
                    send_reminder_email(product, days_left, user.email)
        print("FoodSaver expiry check completed.")


@app.route("/api/reminders/check", methods=["POST"])
@jwt_required()
def manual_reminder_check():
    user, auth_error = require_current_user()
    if auth_error:
        return auth_error
    if is_rate_limited("manual_check", str(user.id), limit=3, window_seconds=300):
        return jsonify({"error": "Reminder check was recently run. Please wait a few minutes."}), 429
    check_expiry_reminders(user.id)
    return jsonify({"message": "Manual expiry reminder check completed!"})


# ==========================================
# SCHEDULER CONFIGURATION
# ==========================================

scheduler = APScheduler()
app.config["SCHEDULER_API_ENABLED"] = False


def init_database():
    with app.app_context():
        ensure_schema()


init_database()


# ==========================================
# START APPLICATION
# ==========================================

if __name__ == "__main__":
    if not app.config.get("TESTING"):
        scheduler.init_app(app)
        scheduler.add_job(
            id="expiry_reminder_job",
            func=check_expiry_reminders,
            trigger="interval",
            hours=24,
            next_run_time=datetime.now(),
        )
        scheduler.start()

    debug_mode = os.getenv("FLASK_DEBUG", "false").lower() == "true"
    print("FoodSaver authentication and automatic reminder system started!")
    app.run(debug=debug_mode, use_reloader=False, port=int(os.getenv("PORT", "5000")))

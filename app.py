from datetime import datetime, timezone
import json
import sqlite3
import uuid

from flask import Flask, request, jsonify, render_template
from flask_cors import CORS

app = Flask(__name__)
CORS(app)

# Keep the current database path and legacy dashboard_state format unchanged.
DB_NAME = 'presourcing_db'


@app.route('/')
def index():
    return render_template('presourcing-dashboard.html')


def init_db():
    conn = sqlite3.connect(DB_NAME)
    cursor = conn.cursor()
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS dashboard_state (
            id INTEGER PRIMARY KEY,
            data_type TEXT UNIQUE,
            json_data TEXT
        )
    ''')
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS project_activity (
            activity_id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            activity_type TEXT NOT NULL,
            payload_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL
        )
    ''')
    cursor.execute('''
        CREATE INDEX IF NOT EXISTS idx_project_activity_project_created
        ON project_activity(project_id, created_at)
    ''')
    conn.commit()
    conn.close()


init_db()


@app.route('/api/presourcing', methods=['GET'])
def get_data():
    conn = sqlite3.connect(DB_NAME)
    cursor = conn.cursor()

    cursor.execute("SELECT json_data FROM dashboard_state WHERE data_type = 'projects'")
    row_proj = cursor.fetchone()

    cursor.execute("SELECT json_data FROM dashboard_state WHERE data_type = 'team'")
    row_team = cursor.fetchone()

    conn.close()

    projects_data = json.loads(row_proj[0]) if row_proj else []
    team_data = json.loads(row_team[0]) if row_team else []

    return jsonify({
        "projects": projects_data,
        "team": team_data
    }), 200


@app.route('/api/presourcing', methods=['POST'])
def save_data():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "request body must be a JSON object"}), 400
    projects_data = payload.get('projects', [])
    team_data = payload.get('team', [])

    if not isinstance(projects_data, list) or not isinstance(team_data, list):
        return jsonify({"error": "projects and team must be arrays"}), 400

    conn = sqlite3.connect(DB_NAME)
    cursor = conn.cursor()

    cursor.execute('''
        INSERT INTO dashboard_state (data_type, json_data)
        VALUES ('projects', ?)
        ON CONFLICT(data_type) DO UPDATE SET json_data=excluded.json_data
    ''', (json.dumps(projects_data),))

    cursor.execute('''
        INSERT INTO dashboard_state (data_type, json_data)
        VALUES ('team', ?)
        ON CONFLICT(data_type) DO UPDATE SET json_data=excluded.json_data
    ''', (json.dumps(team_data),))

    conn.commit()
    conn.close()

    return jsonify({"message": "Data saved successfully"}), 200


@app.route('/api/presourcing/activities', methods=['GET'])
def get_project_activities():
    project_id = request.args.get('project_id')
    conn = sqlite3.connect(DB_NAME)
    cursor = conn.cursor()

    if project_id:
        cursor.execute('''
            SELECT activity_id, project_id, activity_type, payload_json, created_at
            FROM project_activity
            WHERE project_id = ?
            ORDER BY created_at ASC
            LIMIT 2000
        ''', (project_id,))
    else:
        cursor.execute('''
            SELECT activity_id, project_id, activity_type, payload_json, created_at
            FROM project_activity
            ORDER BY created_at ASC
            LIMIT 10000
        ''')

    rows = cursor.fetchall()
    conn.close()

    activities = []
    for row in rows:
        try:
            activity_payload = json.loads(row[3] or '{}')
        except (TypeError, json.JSONDecodeError):
            activity_payload = {}
        activities.append({
            "activity_id": row[0],
            "project_id": row[1],
            "activity_type": row[2],
            "payload": activity_payload,
            "created_at": row[4]
        })

    return jsonify({"activities": activities}), 200


@app.route('/api/presourcing/activities', methods=['POST'])
def create_project_activity():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "request body must be a JSON object"}), 400
    project_id = str(data.get('project_id') or '').strip()
    activity_type = str(data.get('activity_type') or '').strip()
    activity_id = str(data.get('activity_id') or uuid.uuid4())
    activity_payload = data.get('payload', {})
    if activity_payload is None:
        activity_payload = {}

    if not project_id or not activity_type:
        return jsonify({"error": "project_id and activity_type are required"}), 400
    if not isinstance(activity_payload, dict):
        return jsonify({"error": "payload must be an object"}), 400

    created_at = datetime.now(timezone.utc).isoformat(timespec='seconds')
    payload_json = json.dumps(activity_payload, ensure_ascii=False)

    conn = sqlite3.connect(DB_NAME)
    cursor = conn.cursor()
    cursor.execute('''
        INSERT OR IGNORE INTO project_activity
            (activity_id, project_id, activity_type, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?)
    ''', (activity_id, project_id, activity_type, payload_json, created_at))
    conn.commit()
    cursor.execute('''
        SELECT activity_id, project_id, activity_type, payload_json, created_at
        FROM project_activity WHERE activity_id = ?
    ''', (activity_id,))
    row = cursor.fetchone()
    conn.close()

    try:
        stored_payload = json.loads(row[3] or '{}')
    except (TypeError, json.JSONDecodeError):
        stored_payload = {}

    return jsonify({
        "activity": {
            "activity_id": row[0],
            "project_id": row[1],
            "activity_type": row[2],
            "payload": stored_payload,
            "created_at": row[4]
        }
    }), 201


if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5000, debug=True)

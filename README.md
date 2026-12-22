# Matt Vena Powerlifting

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/sjoh6136/letsworkout)

개인용 운동 루틴/기록 웹앱입니다. 현재 실행 진입점은 `serve.py` 하나이며, Flask가 정적 UI와 API를 함께 제공합니다.

## 구조

- `serve.py`: Render/Gunicorn 호환을 유지하는 얇은 WSGI 진입점
- `app/`: Flask 설정, 인증, Google Sheets 저장, 프로그레션, 로그 처리
- `app/routes/`: 인증·설정·운동·기록·헬스장·상태 확인 Blueprint
- `src/main/resources/static/index.html`: 화면 마크업과 정적 파일 로딩 순서
- `src/main/resources/static/js/`: 상태·API·저장·운동·타이머·기록 등 프런트 기능 모듈
- `src/main/resources/static/css/`: 기본 및 기록 편집기 스타일
- `src/main/resources/static/styles.css`: 기존 컴포넌트/호환 스타일

기존 배포 명령인 `gunicorn serve:app`은 그대로 유지됩니다.

## 로컬 실행

```powershell
pip install -r requirements.txt
python serve.py
```

브라우저에서 `http://localhost:8080`으로 접속합니다. iPhone에서 테스트할 때는 PC와 같은 Wi-Fi에 연결한 뒤 `http://PC_IP:8080`으로 접속합니다.

## Google Sheets 저장소

운동 기록, SBD 1RM 설정, 헬스장 장비 설정, 로그인 계정/세션은 Google Sheets를 기준 저장소로 사용합니다.

- Spreadsheet ID: `1EZYNSFxd7iuEbKRCNSYyB-rVHz72TkS4TOAJcUxabBA`
- 1RM/분할 설정 탭: `Setting_1RM`
- 운동 로그 탭: `Workout_Logs`
- 헬스장 설정 탭: `Gym_Settings`
- 로그인 계정 탭: `User_Accounts`
- 자동 로그인 세션 탭: `User_Sessions`

처음 배포 후 `User_Accounts`가 비어 있으면 앱 첫 화면에서 계정을 먼저 생성합니다. 이후에는 해당 계정으로 로그인하고, 로그아웃 전까지 브라우저에 자동 로그인 세션이 유지됩니다.

로컬에서는 루트의 `credentials.json`을 읽습니다. 이 파일은 GitHub에 올리지 않습니다.

Render에서는 서비스의 `Environment` 메뉴에서 아래 중 하나를 설정합니다.

- 권장: `GOOGLE_APPLICATION_CREDENTIALS_JSON` 환경변수에 `credentials.json` 전체 내용을 붙여넣기
- 대안: Secret File로 `credentials.json`을 업로드

필수 환경변수:

```text
GOOGLE_SHEETS_SPREADSHEET_ID=1EZYNSFxd7iuEbKRCNSYyB-rVHz72TkS4TOAJcUxabBA
APP_TIMEZONE=Asia/Seoul
```

Google Sheets 연결에 실패하면 앱은 기존처럼 로컬 JSON 파일에 임시 저장합니다.

## Render 배포

```text
Build Command: pip install -r requirements.txt
Start Command: gunicorn serve:app --bind 0.0.0.0:$PORT
Health Check Path: /healthz
```

Render 무료 인스턴스는 유휴 상태에서 잠들 수 있으므로 첫 접속이 느리거나 일시적으로 실패할 수 있습니다.

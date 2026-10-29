import os
from dotenv import load_dotenv
import requests
import time
from datetime import datetime
from zoneinfo import ZoneInfo

load_dotenv()

API_KEY = os.getenv("API_KEY")
ITST_ID = "20392"

SIGNAL_URL = (
    "https://t-data.seoul.go.kr/apig/apiman-gateway/tapi/"
    "v2xSignalPhaseTimingFusionCurrentInfo/1.0"
)

DIRECTIONS = {
    "nt": "North",
    "ne": "NorthEast",
    "et": "East",
    "se": "SouthEast",
    "st": "South",
    "sw": "SouthWest",
    "wt": "West",
    "nw": "NorthWest",
}


SYNC_BUFFER = 0.5

KST = ZoneInfo("Asia/Seoul")

session = requests.Session()


def normalize_data(result):
    if isinstance(result, list):
        return result

    if isinstance(result, dict):
        for key in ["data", "items", "item", "result"]:
            if key in result:
                value = result[key]

                if isinstance(value, list):
                    return value

                if isinstance(value, dict):
                    return [value]

        if "itstId" in result:
            return [result]

    return []


def get_signal(itst_id):
    params = {
        "apikey": API_KEY,
        "itstId": itst_id,
        "type": "json",
        "pageNo": 1,
        "numOfRows": 10,
    }

    response = session.get(SIGNAL_URL, params=params, timeout=5)

    if response.status_code == 429:
        print("Too many requests.")
        return None

    response.raise_for_status()

    rows = normalize_data(response.json())

    if not rows:
        return None

    return rows[0]


def get_data_age(data):
    try:
        trsm_tm = str(data["trsmTm"]).zfill(6)

        hour = int(trsm_tm[0:2])
        minute = int(trsm_tm[2:4])
        second = int(trsm_tm[4:6])

        millisecond = int(data.get("trsmMs", 0))

        data_time = datetime(
            int(data["trsmYear"]),
            int(data["trsmMt"]),
            int(data["trsmDy"]),
            hour,
            minute,
            second,
            millisecond * 1000,
            tzinfo=KST,
        )

        now = datetime.now(KST)

        age = (now - data_time).total_seconds()

        return max(0.0, age)

    except (KeyError, TypeError, ValueError):
        # timestamp가 제대로 없으면 보정하지 않음
        return 0.0


def get_available_directions(data):
    available = []

    for code, name in DIRECTIONS.items():

        state = data.get(f"{code}PdsgStatNm")
        remain = data.get(f"{code}PdsgRmdrCs")

        if state is not None or remain is not None:
            available.append(code)

    return available


def get_pedestrian_signal(data, code, data_age):
    state = data.get(f"{code}PdsgStatNm")
    remain = data.get(f"{code}PdsgRmdrCs")

    if state is None and remain is None:
        return None

    try:
        raw_remain = float(remain) / 10

        corrected_remain = max(0.0, raw_remain - data_age)

    except (TypeError, ValueError):
        raw_remain = None
        corrected_remain = None

    return {
        "code": code,
        "direction": DIRECTIONS[code],
        "state": state,
        "raw_remain": raw_remain,
        "remain": corrected_remain,
    }


def state_to_text(state):
    if state == "protected-Movement-Allowed":
        return "Green Light"

    if state == "stop-And-Remain":
        return "Red Light"

    return state or "No state"


def select_direction():

    print(f"Checking intersection {ITST_ID}...")

    data = get_signal(ITST_ID)

    if data is None:
        print("DATA N/A")
        return None

    available = get_available_directions(data)

    if not available:
        print("No pedestrian signal data.")
        return None

    print()
    print("Available pedestrian signals:")
    print("-" * 35)

    for code in available:
        state = data.get(f"{code}PdsgStatNm")
        remain = data.get(f"{code}PdsgRmdrCs")

        if remain is not None:
            remain_sec = float(remain) / 10
            remain_text = f"{remain_sec:.1f} sec"
        else:
            remain_text = "-"

        print(
            f"{code:2} | "
            f"{DIRECTIONS[code]:10} | "
            f"{state_to_text(state):12} | "
            f"{remain_text}"
        )

    print("-" * 35)

    while True:

        selected = input("\nEnter direction code: ").strip().lower()

        if selected in available:
            return selected

        print(f"Invalid direction. " f"Choose from: {', '.join(available)}")


def run_signal_demo(selected_direction):

    api_count = 0

    while True:
        data = get_signal(ITST_ID)

        if data is None:
            print("DATA N/A")
            time.sleep(5)
            continue

        api_count += 1

        data_age = get_data_age(data)

        signal = get_pedestrian_signal(data, selected_direction, data_age)

        if signal is None:
            print(f"No signal data for {selected_direction}")
            time.sleep(5)
            continue

        if signal["remain"] is None:
            print("Remaining time N/A")
            time.sleep(5)
            continue

        wait_time = signal["remain"] + data_age + SYNC_BUFFER

        start_time = time.monotonic()

        while True:

            elapsed = time.monotonic() - start_time

            local_remaining = max(0.0, signal["remain"] - elapsed)

            next_api = max(0.0, wait_time - elapsed)

            print("\033[2J\033[H", end="")

            print(f"Intersection ID : {ITST_ID}")

            print(
                f"Direction       : "
                f"{selected_direction} "
                f"({signal['direction']})"
            )

            if local_remaining > 0:

                print(f"Signal          : " f"{state_to_text(signal['state'])}")

                print(f"Remaining       : " f"{local_remaining:.1f} sec")

            else:

                print("Signal          : Updating...")

                print("Remaining       : 0.0 sec")

            print(f"Data age      : " f"{data_age:.2f} sec")

            print(f"API calls       : " f"{api_count}")

            print(f"Next API call   : " f"{next_api:.1f} sec")

            if elapsed >= wait_time:
                break

            time.sleep(1)


if __name__ == "__main__":
    selected_direction = select_direction()
    if selected_direction is not None:
        run_signal_demo(selected_direction)

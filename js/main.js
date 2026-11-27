const byId = id => document.getElementById(id);
const setText = (id, value) => { byId(id).textContent = value; };
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const home = {
  name: "의왕시",
  latitude: 37.3449,
  longitude: 126.9683,
  type: "집"
};

const cities = {
  dialog: byId("cities-dialog"),
  list: byId("city-list"),
  input: byId("city-input")
};

const forecastEndpoint = "https://api.open-meteo.com/v1/forecast";
let activePlace = home;
let requestId = 0;

function readStorage(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

let savedCities = readStorage("weather-fit-cities", []);
if (!Array.isArray(savedCities)) savedCities = [];

function format(value, unit = "", digits = 0) {
  if (!Number.isFinite(value)) return "—";

  const number = value.toLocaleString("ko-KR", {
    maximumFractionDigits: digits
  });

  return `${number}${unit}`;
}

async function fetchJson(endpoint, parameters) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams(parameters);

  const response = await fetch(url, { signal: AbortSignal.timeout(12000) });

  if (!response.ok) {
    throw new Error(`API 오류 (${response.status})`);
  }

  return response.json();
}

function weatherIcon(code, isDay) {
  if (!Number.isFinite(code)) return "—";
  if (code === 0) return isDay === 0 ? "🌙" : "☀️";
  if (code <= 2) return isDay === 0 ? "☁️" : "⛅";
  if (code === 3) return "☁️";
  if (code <= 48) return "🌫️";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "❄️";
  if (code >= 95) return "⛈️";
  return "🌧️";
}

function localTimeLabel(datetime) {
  if (!datetime) return "—";

  const [hour, minute] = datetime.slice(11, 16).split(":").map(Number);
  const period = hour < 12 ? "오전" : "오후";

  return `${period} ${hour % 12 || 12}:${String(minute).padStart(2, "0")}`;
}

function displayMoon() {
  const referenceNewMoon = Date.UTC(2000, 0, 6, 18, 14);
  const lunarCycle = 29.530588853;
  const elapsedDays = (Date.now() - referenceNewMoon) / 86400000;
  const phase = ((elapsedDays % lunarCycle) + lunarCycle) % lunarCycle;
  const index = Math.round(phase / lunarCycle * 8) % 8;

  const phases = [
    ["🌑", "삭"],
    ["🌒", "초승달"],
    ["🌓", "상현달"],
    ["🌔", "상현망간의 달"],
    ["🌕", "보름달"],
    ["🌖", "하현망간의 달"],
    ["🌗", "하현달"],
    ["🌘", "그믐달"]
  ];

  const [icon, name] = phases[index];
  setText("moon-icon", icon);
  setText("moon-phase", name);
}

function displaySun(currentTime, sunrise, sunset) {
  setText("sunset", localTimeLabel(sunset));
  setText("sunrise", `일출 ${localTimeLabel(sunrise)}`);

  const marker = byId("sun-marker");
  const minutes = time => Number(time.slice(11, 13)) * 60 + Number(time.slice(14, 16));
  const validTimes = Boolean(sunrise && sunset && minutes(sunset) > minutes(sunrise));
  const isDaytime = validTimes && currentTime >= sunrise && currentTime <= sunset;

  marker.style.visibility = isDaytime ? "visible" : "hidden";

  if (isDaytime) {
    const progress = (minutes(currentTime) - minutes(sunrise))
      / (minutes(sunset) - minutes(sunrise));

    marker.setAttribute("cx", 10 + progress * 180);
    marker.setAttribute("cy", 55 - 174 * progress * (1 - progress));
  }
}

function uvLevel(value) {
  if (value < 3) return "낮음";
  if (value < 6) return "보통";
  if (value < 8) return "높음";
  if (value < 11) return "매우 높음";
  return "위험";
}

function displayUv(value, maximum) {
  const available = Number.isFinite(value);
  setText("uv", format(value, "", 1));
  setText("uv-level", available ? uvLevel(value) : "");
  setText("uv-status", available ? "수신 완료" : "데이터 없음");

  const marker = byId("uv-marker");
  marker.hidden = !available;

  if (available) {
    marker.style.setProperty("--uv-position", `${clamp(value / 11, 0, 1) * 100}%`);
  }

  setText("uv-note", Number.isFinite(maximum)
    ? `오늘 최고 ${format(maximum, "", 1)} · ${uvLevel(maximum)}`
    : "오늘의 최대 UV 지수 정보가 없어요.");
}

function displayRain(daily, today) {
  setText("rain", format(daily.precipitation_sum[today], "mm", 1));

  const next = daily.precipitation_sum.findIndex(
    (amount, index) => index > today && amount >= 0.1
  );

  if (next >= 0) {
    const date = new Date(`${daily.time[next]}T12:00:00Z`);
    const weekday = new Intl.DateTimeFormat("ko-KR", {
      weekday: "long",
      timeZone: "UTC"
    }).format(date);

    const amount = format(daily.precipitation_sum[next], "mm", 1);
    setText("rain-note", `${weekday}에 ${amount}의 강수가 예상돼요.`);
    return;
  }

  const futureDays = daily.precipitation_sum.slice(today + 1);
  const hasForecast = futureDays.some(Number.isFinite);

  setText("rain-note", hasForecast
    ? "남은 주간 예보에 강수가 잡혀 있지 않아요."
    : "이후 강수 예보 정보가 없어요.");
}

function displayPressure(pressure, previous) {
  setText("pressure", format(pressure));

  const gauge = byId("pressure-gauge");
  const angle = Number.isFinite(pressure)
    ? clamp((pressure - 980) / 60, 0, 1) * 270 - 135
    : 0;
  gauge.style.setProperty("--pressure-angle", `${angle}deg`);

  if (!Number.isFinite(pressure) || !Number.isFinite(previous)) {
    setText("pressure-trend", "—");
    return;
  }

  const change = pressure - previous;
  let trend = "→ 유지";

  if (change >= 0.5) trend = "↑ 상승";
  if (change <= -0.5) trend = "↓ 하락";

  setText("pressure-trend", trend);
}

function displayHourly(hourly, currentTime) {
  const list = byId("hourly");
  const nextHours = hourly.time
    .map((time, index) => ({ time, index }))
    .filter(entry => entry.time > currentTime)
    .slice(0, 6);

  const items = nextHours.map(({ time, index }) => {
    const item = document.createElement("li");
    const icon = weatherIcon(hourly.weather_code[index], hourly.is_day[index]);
    const temperature = format(hourly.temperature_2m[index], "°");
    item.append(time.slice(11, 16), document.createElement("br"),
      icon, document.createElement("br"), temperature);
    return item;
  });

  list.replaceChildren(...items);
}

function displayForecast(data) {
  const { current, hourly, daily } = data;
  const today = daily.time.indexOf(current.time.slice(0, 10));
  const hour = hourly.time.findLastIndex(time => time <= current.time);
  const previousHour = hourly.time.findLastIndex(time => time < current.time.slice(0, 13) + ":00");
  const visibility = hourly.visibility[hour];
  const visibilityKm = Number.isFinite(visibility) ? visibility / 1000 : null;

  setText("temperature", format(current.temperature_2m, "°"));
  setText("feels", `체감 온도 ${format(current.apparent_temperature, "°")}`);
  setText("humidity", format(current.relative_humidity_2m, "%"));
  setText("dew-note", `현재 이슬점 ${format(hourly.dew_point_2m[hour], "°")}`);
  setText("wind", format(current.wind_speed_10m, " km/h", 1));
  setText("snow", format(hourly.snow_depth[hour], " m", 2));
  setText("visibility", format(visibilityKm, "km", 1));

  let visibilityNote = "가시거리 정보가 없어요.";
  if (visibilityKm !== null) {
    visibilityNote = visibilityKm >= 10
      ? "가시거리가 좋아요."
      : "멀리 있는 물체가 흐리게 보일 수 있어요.";
  }
  setText("visibility-note", visibilityNote);

  displaySun(current.time, daily.sunrise[today], daily.sunset[today]);
  displayUv(hourly.uv_index[hour], daily.uv_index_max[today]);
  displayRain(daily, today);
  displayPressure(current.pressure_msl, hourly.pressure_msl[previousHour]);
  displayHourly(hourly, current.time);
}

function resetWeather() {
  const ids = [
    "temperature", "rain", "visibility", "humidity", "pressure", "pressure-trend",
    "wind", "snow", "waves", "dew-note", "rain-note", "visibility-note"
  ];

  ids.forEach(id => setText(id, "—"));
  setText("feels", "체감 온도 —");
  byId("hourly").replaceChildren();
  displaySun("", null, null);
  displayUv(null, null);
  displayPressure(null, null);
  setText("uv-status", "대기 중");
}

async function loadMarine(coords, id) {
  try {
    const data = await fetchJson("https://marine-api.open-meteo.com/v1/marine", {
      ...coords,
      current: "wave_height",
      cell_selection: "nearest"
    });

    if (id !== requestId) return;

    const wave = data.current?.wave_height;
    setText("waves", Number.isFinite(wave) ? format(wave, " m", 2) : "데이터 없음");
    setText("marine-status", Number.isFinite(wave) ? "수신 완료" : "데이터 없음");
  } catch (error) {
    if (id !== requestId) return;

    console.error("Marine API", error);
    setText("waves", "데이터를 불러오지 못했어요.");
    setText("marine-status", "요청 실패");
  }
}

async function loadWeather(place) {
  const id = ++requestId;
  activePlace = place;

  const { latitude, longitude, name, type } = place;
  const coords = { latitude, longitude };

  resetWeather();
  displayMoon();
  setText("place", name);
  setText("place-type", type);
  setText("latitude", latitude.toFixed(5));
  setText("longitude", longitude.toFixed(5));
  setText("status", `${name} 날씨를 불러오는 중…`);
  setText("weather-status", "요청 중");
  setText("marine-status", "요청 중");

  byId("map-link").href =
    `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=12/${latitude}/${longitude}`;

  void loadMarine(coords, id);

  try {
    const data = await fetchJson(forecastEndpoint, {
      ...coords,
      timezone: "auto",
      past_days: 1,
      forecast_days: 7,
      current: "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,pressure_msl",
      hourly: "temperature_2m,weather_code,is_day,dew_point_2m,snow_depth,visibility,uv_index,pressure_msl",
      daily: "sunrise,sunset,uv_index_max,precipitation_sum"
    });

    if (id !== requestId) return;

    displayForecast(data);
    setText("weather-status", "수신 완료");
    setText("status", "");
  } catch (error) {
    if (id !== requestId) return;

    console.error("Weather API", error);
    setText("weather-status", "요청 실패");
    setText("uv-status", "수신 실패");
    setText("status", "날씨를 불러오지 못했어요. 지역을 다시 선택해 주세요.");
  }
}

function showCities() {
  const places = [home, ...savedCities];
  const items = places.map(place => {
    const item = document.createElement("li");
    const button = document.createElement("button");

    button.type = "button";
    button.textContent = place.type === "집" ? `${place.name} · 집` : place.name;
    button.addEventListener("click", () => {
      cities.dialog.close();
      void loadWeather(place);
    });

    item.append(button);
    return item;
  });

  cities.list.replaceChildren(...items);
  setText("city-status", "");
  cities.dialog.showModal();
}

byId("cities-button").addEventListener("click", showCities);

byId("city-form").addEventListener("submit", async event => {
  event.preventDefault();
  const query = cities.input.value.trim();

  if (!query) {
    setText("city-status", "도시 이름을 입력해 주세요.");
    return;
  }

  const button = byId("search-button");
  button.disabled = true;
  setText("city-status", "도시를 찾는 중…");

  try {
    const data = await fetchJson(
      "https://geocoding-api.open-meteo.com/v1/search",
      { name: query, count: 1, language: "ko" }
    );

    const city = data.results?.[0];

    if (!city) {
      setText("city-status", "도시를 찾지 못했어요. 다른 이름으로 검색해 주세요.");
      return;
    }

    const place = {
      name: city.name,
      latitude: city.latitude,
      longitude: city.longitude,
      type: city.country ?? "검색한 지역"
    };

    savedCities = [place, ...savedCities.filter(saved =>
      saved.latitude !== place.latitude || saved.longitude !== place.longitude
    )].slice(0, 8);

    try {
      localStorage.setItem("weather-fit-cities", JSON.stringify(savedCities));
    } catch (error) {
      console.error("지역 목록 저장", error);
    }

    cities.input.value = "";
    cities.dialog.close();
    void loadWeather(place);
  } catch (error) {
    console.error("도시 검색", error);
    setText("city-status", "검색에 실패했어요. 잠시 후 다시 시도해 주세요.");
  } finally {
    button.disabled = false;
  }
});

byId("location-button").addEventListener("click", () => {
  if (!window.isSecureContext || !navigator.geolocation) {
    setText("geo-status", "사용할 수 없음");
    setText("status", "위치 기능은 Live Server 또는 HTTPS에서 열어 주세요.");
    return;
  }

  const button = byId("location-button");
  button.disabled = true;
  setText("geo-status", "확인 중");
  setText("status", "현재 위치를 확인하는 중…");

  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      button.disabled = false;
      setText("geo-status", "권한 허용 · 확인 완료");

      void loadWeather({
        name: "내 위치",
        latitude: coords.latitude,
        longitude: coords.longitude,
        type: "현재 위치 날씨"
      });
    },
    error => {
      button.disabled = false;
      setText("geo-status", error.code === 1 ? "권한 거부" : "확인 실패");
      setText("status", error.code === 1
        ? "브라우저의 사이트 설정에서 위치 권한을 허용해 주세요."
        : "현재 위치를 확인하지 못했어요. 지역 목록에서 도시를 검색해 주세요.");
    },
    { timeout: 10000, maximumAge: 60000 }
  );
});

const reportDialog = byId("report-dialog");

byId("report-button").addEventListener("click", () => {
  setText("report-status", "");
  reportDialog.showModal();
});

byId("report-form").addEventListener("submit", event => {
  event.preventDefault();

  const input = byId("report-input");
  const note = input.value.trim();

  if (!note) {
    setText("report-status", "관찰한 날씨를 입력해 주세요.");
    return;
  }

  const storedReports = readStorage("weather-fit-reports", []);
  const reports = Array.isArray(storedReports) ? storedReports : [];

  try {
    const report = {
      place: activePlace.name,
      note,
      createdAt: new Date().toISOString()
    };

    localStorage.setItem("weather-fit-reports", JSON.stringify([...reports, report]));
    input.value = "";
    setText("report-status", "이 브라우저에 기록했어요.");
  } catch (error) {
    console.error("문제 리포트 저장", error);
    setText("report-status", "기록을 저장하지 못했어요.");
  }
});

void loadWeather(home);
# Enthalpy Climate Control & Tomato Digital Farming (`enthalpy_climate_ctrl`)

미국 텍사스주 휴스턴 서부 실리(Sealy, TX) 지역 5ha 규모 토마토 유리온실 구축 및 디지털 파밍 운영을 위한 환경제어·재배계획 시뮬레이터 및 사전조사 자료 저장소입니다[cite: 15, 17, 25].

---

## 1. 프로젝트 개요 및 핵심 배경

* **대상지 및 작물:** 미국 텍사스주 오스틴 카운티 실리(Sealy, TX) 5ha 토마토 온실 (비교 기준: 충남 논산)[cite: 15, 17, 25]
* **기후 및 공조 설계 방향:** 고온다습한 여름철(6~8월)에는 하계 휴작 작형, 고측고 자연환기, 이중 스크린(알루미늄 50% 차광 및 산광·보온), 고압 포그 단열냉각을 우선 적용하고 기계식 냉방은 비상·제한적으로 운용[cite: 17, 22, 27]
* **핵심 제어·분석 프레임워크:**
  * **9S-9P 생리 목표 레이어:** 9-Step 생애주기 × 9-Period 일주기 기반 목표 온·습도 및 엔탈피 기준선($h_{target}$) 설정[cite: 15, 26]
  * **엔탈피 공조 실행 레이어:** 내부·외부·목표 엔탈피($h_{in}, h_{out}, h_{target}$) 및 편차($\Delta h$) 기반 구동기 우선순위·개도율 연산[cite: 15, 24, 26]
  * **생리 보정 수확량·순광합성($P_n$) 시뮬레이션:** 자연광·보광 DLI와 Tetens 공식 기반 VPD, 온도·$\text{CO}_2$ 가중치($K_{vpd}, K_{temp}, K_{co2}, K_{total}$)를 결합한 수확량 및 시차(Time-lag) 스윙 분석[cite: 15, 18, 20]

---

## 2. 주요 변수 네이밍 규격 (요약)

| 구분 | 변수 코드 예시 | 원본 기호 / 범위 | 단위 및 설명 |
| :--- | :--- | :--- | :--- |
| **환경 및 열역학 연산** | `env_enthalpy_in` / `env_enthalpy_out` / `env_enthalpy_target` / `env_enthalpy_diff` | $h_{in}, h_{out}, h_{target}, \Delta h$ | $\text{kJ/kg}$, 내·외부·목표 엔탈피 및 에너지 편차[cite: 15] |
| **미기상 및 생리 지표** | `env_temp_dry`, `env_humidity_abs`, `env_pressure_local`, `env_vapor_pressure`, `env_rh`, `env_vpd`, `env_dli`, `env_ach`, `env_crop_temp`, `env_cwsi` | $t/T, x, P_{local}, e, RH, VPD, DLI, ACH, T_{crop}, CWSI$ | $\text{℃}, \text{kg/kg}, \text{hPa}, \text{kPa}, \%, \text{mol}\cdot\text{m}^{-2}\cdot\text{d}^{-1}, \text{h}^{-1}$ 등[cite: 15] |
| **제어 및 의사결정 코드** | `ctrl_layer1_code`, `ctrl_screen1_pos`, `ctrl_screen2_pos`, `ctrl_layer3_code`, `ctrl_actuator_priority` | `AC-01~AC-14`, `0~100%`, `N/R/W/L/S`, `1~5` | 상태 진단, 스크린 개도율, 기상 인터락, 구동기 우선순위[cite: 15] |

---

## 3. 저장소 구성 및 실행 안내

* `app.py` / `requirements.txt`: Streamlit Cloud 배포용 진입 스크립트 및 파이썬 의존성 파일
* `index.html`, `src/`, `public/`, `package.json`, `vite.config.ts`: 웹 시뮬레이터 및 프런트엔드 인터페이스 구성 파일
* **Streamlit Cloud 배포 시 확인 사항:**
  1. GitHub 저장소 기본 브랜치(`main`) 및 공개 여부 확인
  2. Streamlit Cloud 배포 설정에서 **Repository**, **Branch(`main`)**, **Main file path(`app.py`)** 지정 후 배포

---

## 4. 참고 자료

* 텍사스 실리 토마토 농업환경 사전조사 취합본 및 디지털 파밍 보고서 초안[cite: 15, 25, 27]
* Weather Spark / PlantMaps 등 지역 기상 및 일사량 비교 데이터[cite: 17, 27]

# 거래처 관리페이지

세무사 사무실용 거래처 관리페이지입니다. Cloudflare Pages(화면) + Pages Functions(저장 API) + D1(데이터) + Cloudflare Access(로그인)로 동작합니다.

- `public/index.html` 화면 전체 (홈, 월별 체크리스트, 거래처, 신고·결산, 미수금, 신고대리)
- `functions/api/[[path]].js` 저장 API. 모든 요청에서 Access 로그인 토큰을 검증합니다.
- `test/` 로컬 확인용. `node --no-warnings test/api.test.mjs`, `node --no-warnings test/server.mjs serve`

거래처 데이터는 이 저장소에 넣지 않습니다. D1에만 저장됩니다.

## Cloudflare 설정

1. **Pages 프로젝트**: Workers & Pages → Create → Pages → Connect to Git → 이 저장소 선택.
   Framework preset 없음, Build command 비움, Build output directory `public`.
2. **D1**: Storage & Databases → D1 → Create. 이름은 자유(예: `clients-db`). 표는 첫 접속 때 자동으로 만들어집니다.
3. **바인딩**: Pages 프로젝트 → Settings → Bindings → Add → D1 database. Variable name은 반드시 `DB`.
4. **Access**: Zero Trust → Access → Applications → Add → Self-hosted.
   Application domain에 `프로젝트이름.pages.dev`, 정책은 Allow + Emails에 직원 이메일.
   만든 뒤 Application Audience (AUD) Tag를 복사합니다.
5. **환경 변수**: Pages 프로젝트 → Settings → Variables and Secrets.
   - `ACCESS_TEAM_DOMAIN` = `팀이름.cloudflareaccess.com`
   - `ACCESS_AUD` = 4번에서 복사한 AUD
   - (선택) `ALLOWED_EMAILS` = 쉼표로 구분한 이메일. 넣으면 이 목록 밖 이메일은 API에서도 한 번 더 막습니다.
6. Deployments에서 다시 배포한 뒤 접속 → 이메일 인증 → 왼쪽 아래 "처음 데이터 가져오기"로 초기 데이터 파일을 올립니다.

`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `DB` 중 하나라도 없으면 API는 데이터를 내주지 않습니다.
미리보기 주소(`*.프로젝트이름.pages.dev`)도 같은 검증을 거치므로 로그인 없이는 데이터가 보이지 않습니다.

## 백업

로그인한 상태에서 왼쪽 아래 "백업 내려받기"를 누르면 전체 데이터가 JSON 파일로 저장됩니다. 같은 파일을 `/api/import`로 되돌릴 수 있습니다.

## 배포 기록

- 2026-12-02 Cloudflare Pages 프로젝트 `client-manager`, D1 `clients-db`(바인딩 `DB`), Access 로그인 설정 완료.

## 2차 화면 (2026-12-02)

업무 스케줄러(주간·월간), 펜딩 업무, 프로젝트 매니저, 근태 관리, 업무 매뉴얼, 거래처 히스토리, 연락처, 파일 관리(링크 등록), 원천세 납부서 발송 탭, 설정(회사 기본정보·멤버)을 추가했다.
저장 문서는 `store/tasks`, `store/projects`, `store/attend`, `store/manual`, `store/history`, `store/files`, `store/members`, `store/office` 이며 모두 `{rows:{id:{...}}}` 형태다.
참조 사이트 기능 중 구글 캘린더 연동, 홈택스 자동 수집, 카톡·문자 발송, PC 폴더 스캔, 프로젝트 타임라인(간트)은 넣지 않았다.

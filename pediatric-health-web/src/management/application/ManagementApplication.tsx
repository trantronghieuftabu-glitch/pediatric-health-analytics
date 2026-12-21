import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { IdentityScope, useOperator } from "../security/Identity";
import { can } from "../security/authority";
import { LanguageScope, readAppearance, useWords } from "../state/locale";
import SignInScreen from "../security/SignInScreen";
import WorkspaceFrame from "./WorkspaceFrame";
import { AdminThemeProvider } from "../theme/AdminTheme";
import { AnalyticsFilterScope, ScreenStateScope, mayLeaveScreen } from "../state/screenState";
import { AnalyticsReadScope } from "../state/AnalyticsReadScope";
import { TemporaryIcdSelectionScope } from "../state/temporaryIcdSelection";
import { ForecastJobScope } from "../forecasting/ForecastJob";
import { PdfWorkspace, PdfWorkspaceButton } from "../reporting/PdfExport";
import {
  destinations,
  fromLocation,
  locationFor,
  permittedDestinations,
  type DestinationId,
} from "./destinations";
import "./management.css";
import "./admin-workspace.css";
import "../theme/admin-theme.css";
import "../analytics/analytics-layout.css";
const Dashboard = lazy(() => import("../dashboard/Dashboard"));
const Season = lazy(() => import("../analytics/SeasonStudy"));
const Age = lazy(() => import("../analytics/AgeStudy"));
const Month = lazy(() => import("../analytics/MonthlyStudy"));
const Gender = lazy(() => import("../analytics/GenderStudy"));
const Trend = lazy(() => import("../analytics/TrendStudy"));
const Area = lazy(() => import("../analytics/AreaStudy"));
const SpecificDisease = lazy(() => import("../analytics/diseases/DiseaseStudy"));
const Forecast = lazy(() => import("../forecasting/ForecastStudio"));
const Weather = lazy(() => import("../weather/WeatherStudio"));
const Visibility = lazy(() => import("../governance/DiseaseVisibility"));
const Directory = lazy(() => import("../governance/AccountDirectory"));
const Documents = lazy(() => import("../knowledge/ReferenceDesk"));
const DiseaseReferences = lazy(() => import("../knowledge/DiseaseReferenceLibrary"));
const Data = lazy(() => import("../importing/DataWorkbench"));
const Reports = lazy(() => import("../reporting/ReportBuilder"));
const Personal = lazy(() => import("../personal/PersonalWorkspace"));
const summaryPdf = new Set<DestinationId>(["dashboard", "seasonal", "age-analysis", "monthly-disease-analysis", "gender-analysis",
  "disease-trend-analysis", "areas", "icd-seasonal", "icd-age", "icd-monthly", "icd-gender", "icd-trend", "icd-areas", "forecast", "weather-risk"]);
const pdfScreens = new Set<DestinationId>([...summaryPdf, "parent-disease-eligibility", "medical-knowledge",
  "parent-disease-references", "reports"]);
class RenderFailure extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p role="alert">
        Không thể hiển thị dữ liệu. Hãy tải lại trang. / Unable to display
        records. Reload the page.
      </p>
    ) : (
      this.props.children
    );
  }
}
function Screen({ id }: { id: DestinationId }) {
  switch (id) {
    case "dashboard":
      return <Dashboard />;
    case "seasonal":
      return <Season />;
    case "age-analysis":
      return <Age />;
    case "monthly-disease-analysis":
      return <Month />;
    case "gender-analysis":
      return <Gender />;
    case "disease-trend-analysis":
      return <Trend />;
    case "areas":
      return <Area />;
    case "icd-seasonal":
      return <SpecificDisease key="seasonal" view="seasonal" />;
    case "icd-age":
      return <SpecificDisease key="age" view="age" />;
    case "icd-monthly":
      return <SpecificDisease key="monthly" view="monthly" />;
    case "icd-gender":
      return <SpecificDisease key="gender" view="gender" />;
    case "icd-trend":
      return <SpecificDisease key="trend" view="trend" />;
    case "icd-areas":
      return <SpecificDisease key="areas" view="areas" />;
    case "forecast":
      return <Forecast />;
    case "weather-risk":
      return <Weather />;
    case "parent-disease-eligibility":
      return <Visibility />;
    case "users":
      return <Directory />;
    case "medical-knowledge":
      return <Documents />;
    case "parent-disease-references":
      return <DiseaseReferences />;
    case "data-import":
      return <Data />;
    case "reports":
      return <Reports />;
    default:
      return <Personal section={id} />;
  }
}
function Workspace() {
  const { operator, checking } = useOperator(),
    { say, language } = useWords();
  const [requested, setRequested] = useState(fromLocation),
    [appearance, setAppearance] = useState(readAppearance());
  const lastLocation = useRef(location.href);
  useEffect(() => {
    const pop = (event: PopStateEvent) => {
      if (!mayLeaveScreen()) { history.pushState(history.state, "", lastLocation.current); event.stopImmediatePropagation(); return; }
      lastLocation.current = location.href; setRequested(fromLocation());
    },
      preferences = () => setAppearance(readAppearance());
    window.addEventListener("popstate", pop, true);
    window.addEventListener("sd-preferences-change", preferences);
    return () => {
      window.removeEventListener("popstate", pop, true);
      window.removeEventListener("sd-preferences-change", preferences);
    };
  }, []);
  const available = operator ? permittedDestinations(operator) : [],
    target = requested || available[0]?.[0] || "account",
    page = destinations.find((item) => item[0] === target),
    allowed = available.some((item) => item[0] === target);
  function navigate(id: DestinationId) {
    if (!mayLeaveScreen()) return;
    history.pushState({}, "", locationFor(id));
    lastLocation.current = location.href;
    setRequested(id);
    document.getElementById("management-content")?.focus();
  }
  return (
    <div
      className="mc-app"
      lang={language}
      data-density={String(appearance.adminDensity || "comfortable")}
      data-motion={appearance.reducedMotion === true ? "reduced" : "normal"}
    >
      {checking ? (
        <p role="status" className="mc-loading">
          {say("Đang kiểm tra phiên…", "Checking session…")}
        </p>
      ) : !operator ? (
        <SignInScreen />
      ) : (
        <AdminThemeProvider key={operator.id} userId={operator.id} reducedMotion={appearance.reducedMotion === true}>
        <ForecastJobScope key={operator.id} userId={operator.id} watch={
          (target === "dashboard" || target === "forecast") ? can(operator, "feature.forecast") :
          target === "data-import" && can(operator, "feature.data_import")
        }>
        <TemporaryIcdSelectionScope key={operator.id} userId={operator.id}>
        <AnalyticsFilterScope userId={operator.id}>
        <WorkspaceFrame active={page || destinations[0]} navigate={navigate}>
          {!page ? (
            <p role="alert">
              {say("Không tìm thấy trang.", "Page not found.")}
            </p>
          ) : !allowed ? (
            <p role="alert">
              {say(
                "Tài khoản chưa được cấp quyền truy cập trang này.",
                "This account does not have access to this page.",
              )}
            </p>
          ) : (
            <RenderFailure
              key={`${operator.id}:${page[0]}:${operator.permissions.join(",")}`}
            >
              <Suspense
                fallback={
                  <p role="status">
                    {say("Đang mở trang…", "Opening workspace…")}
                  </p>
                }
              >
                <AnalyticsReadScope user={operator} screen={page[0]}>
                  <ScreenStateScope key={`${operator.id}:${page[0]}`} userId={operator.id} screen={page[0]}>
                    {pdfScreens.has(page[0]) ? <PdfWorkspace operator={operator} title={say(page[1], page[2])} language={language} permission={page[3]}>
                      {summaryPdf.has(page[0]) && <PdfWorkspaceButton />}
                      <Screen id={page[0]} />
                    </PdfWorkspace> : <Screen id={page[0]} />}
                  </ScreenStateScope>
                </AnalyticsReadScope>
              </Suspense>
            </RenderFailure>
          )}
        </WorkspaceFrame>
        </AnalyticsFilterScope>
        </TemporaryIcdSelectionScope>
        </ForecastJobScope>
        </AdminThemeProvider>
      )}
    </div>
  );
}
export default function ManagementApplication() {
  return (
    <LanguageScope>
      <IdentityScope>
        <Workspace />
      </IdentityScope>
    </LanguageScope>
  );
}

import { Routes, Route } from "react-router";
import Overview from "./modules/overview/components/Overview";
import Explore from "./modules/explore/components/Explore";
import DetailLayout from "./modules/shared/components/DetailLayout";
import { Report } from "./routes/Report";
import { FindingPage } from "./routes/FindingPage";
import { Drift } from "./routes/Drift";
import { NotFound } from "./routes/NotFound";
import "./App.css";

function App() {
  return (
    <Routes>
      <Route path="/" element={<Overview />} />
      <Route path="/overview" element={<Overview />} />
      <Route path="/explore" element={<Explore />} />
      <Route path="/:repo" element={<Overview />} />
      <Route path="/:repo/explore" element={<Explore />} />
      <Route element={<DetailLayout />}>
        <Route path="/:repo/report" element={<Report />} />
        <Route path="/:repo/findings/:id" element={<FindingPage />} />
        <Route path="/:repo/drift" element={<Drift showMap={false} />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

export default App;

import { Routes, Route } from "react-router";
import Overview from "./modules/overview/components/Overview";
import Explore from "./modules/explore/components/Explore";
import "./App.css";

function App() {
  return (
    <Routes>
      <Route path="/" element={<Overview />} />
      <Route path="/overview" element={<Overview />} />
      <Route path="/explore" element={<Explore />} />
      <Route path="/:repo" element={<Overview />} />
      <Route path="/:repo/explore" element={<Explore />} />
    </Routes>
  );
}

export default App;

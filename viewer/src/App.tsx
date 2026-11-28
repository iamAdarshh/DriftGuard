import { Routes, Route } from "react-router";
import Overview from "./modules/overview/components/Overview";
import "./App.css";

function App() {
  return (
    <Routes>
      <Route path="/" element={<Overview />} />
      <Route path="/overview" element={<Overview />} />
    </Routes>
  );
}

export default App;

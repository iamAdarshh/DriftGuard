import { ArrowRight, ArrowUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../shared/components/shadcn/button";
import { Card } from "../../shared/components/shadcn/card";
import RepositoryGraph from "./RepositoryGraph";
import Navbar from "../../shared/components/Navbar";
import { repositories } from "../repositories";
import type { Analysis } from "../../../types/analysis";
import { useNavigate, useParams, useSearchParams } from "react-router";

function Overview() {
  const { repo } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const selectedId = repo ?? params.get("repo") ?? repositories[0]?.id ?? "";
  const [result, setResult] = useState<{ id: string; analysis: Analysis | null; error: string | null } | null>(null);
  const analysis = result?.id === selectedId ? result.analysis : null;
  const error = !repositories.some((repository) => repository.id === selectedId)
    ? "No repository analyses were found in results/."
    : result?.id === selectedId ? result.error : null;
  useEffect(() => {
    let active = true;
    const repository = repositories.find((item) => item.id === selectedId);
    if (!repository) return;
    repository
      .load()
      .then((data) => {
        if (active) setResult({ id: selectedId, analysis: data, error: null });
      })
      .catch(() => {
        if (active) setResult({ id: selectedId, analysis: null, error: `Could not load ${selectedId} analysis.` });
      });
    return () => {
      active = false;
    };
  }, [selectedId]);
  const fileCount =
    analysis?.meta.languages.reduce((sum, item) => sum + item.files, 0) ?? 0;
  const lineCount =
    analysis?.meta.languages.reduce((sum, item) => sum + item.lines, 0) ?? 0;
  const languageColors = ["#7052e8", "#b8a6ef", "#ddd5f4"];
  const languageBreakdown = (analysis?.meta.languages ?? [])
    .slice()
    .sort((a, b) => b.lines - a.lines || a.language.localeCompare(b.language))
    .slice(0, 3)
    .map((item, index) => ({
      name: item.language === "java" ? "Java" : "TypeScript",
      percentage: lineCount ? Math.round((item.lines / lineCount) * 100) : 0,
      color: languageColors[index],
    }));
  const structuralFindings =
    analysis?.findings.filter((finding) => finding.dimension === "structure") ??
    [];
  const changeRiskFindings =
    analysis?.findings.filter(
      (finding) => finding.dimension === "change_risk",
    ) ?? [];
  const getVerdict = (count: number) =>
    count === 0 ? "No findings" : count >= 3 ? "Needs attention" : "Review";
  const stability = analysis
    ? analysis.findings.length === 0
      ? 100
      : fileCount > 0
        ? Math.max(
            0,
            100 - Math.round((analysis.findings.length / fileCount) * 100),
          )
        : 0
    : null;
  return (
    <>
      <Navbar />
      <main className="min-h-screen bg-[#f4f5f8] px-[3.8%] pb-[30px] pt-[39px] max-[1250px]:px-[3%] max-[900px]:px-[22px] max-[640px]:px-[15px] max-[640px]:pt-[25px]">
        <section className="mb-[50px] flex items-center justify-between gap-6 max-[900px]:mb-7 max-[900px]:items-start max-[900px]:flex-col max-[900px]:gap-2">
          <div>
            <div className="text-sm font-bold tracking-[1.1px] text-[#8790a3] max-[640px]:text-xs">
              WORKSPACE / REPOSITORIES
            </div>
            <h1 className="mt-[18px] font-[Manrope,Arial,sans-serif] text-[43px] font-extrabold leading-[1.15] tracking-[-1.3px] text-[#171a25] max-[1250px]:text-4xl max-[640px]:mt-[13px] max-[640px]:text-[30px]">
              A clearer view of your code.
            </h1>
            <p className="mt-[13px] text-xl text-[#858da0] max-[1250px]:text-[17px] max-[640px]:mt-2 max-[640px]:text-[15px]">
              Understand your repository. Find the friction. Ship with
              confidence.
            </p>
          </div>
          <div className="mt-9 flex items-center gap-[17px] max-[900px]:mt-4 max-[640px]:w-full max-[640px]:gap-[9px]">
            <select
              aria-label="Select repository"
              value={selectedId}
              onChange={(event) => navigate(`/${encodeURIComponent(event.target.value)}`)}
              className="flex h-[63px] min-w-[340px] rounded-xl border border-[#d8dce5] bg-white px-[21px] text-lg font-semibold text-[#42485b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#7052e8] max-[1250px]:min-w-[250px] max-[900px]:h-[54px] max-[900px]:min-w-0 max-[900px]:flex-1 max-[640px]:px-[11px] max-[640px]:text-[13px]"
            >
              {repositories.map((repository) => (
                <option key={repository.id} value={repository.id}>
                  {repository.id}
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              className="flex h-[63px] min-w-[245px] items-center justify-center gap-[15px] rounded-xl border-[#d8dce5] bg-white px-[21px] text-lg font-semibold text-[#42485b] hover:border-[#c5bfed] max-[1250px]:min-w-[180px] max-[900px]:h-[54px] max-[900px]:min-w-0 max-[900px]:flex-1 max-[640px]:gap-1.5 max-[640px]:px-[10px] max-[640px]:text-[13px]"
            >
              Export report <ArrowUpRight size={18} />
            </Button>
          </div>
        </section>

        <section className="grid grid-cols-[minmax(0,1.67fr)_minmax(430px,0.98fr)] items-stretch gap-[33px] max-[1250px]:grid-cols-[minmax(0,1.45fr)_minmax(360px,0.95fr)] max-[1250px]:gap-[22px] max-[1100px]:grid-cols-1 max-[1100px]:gap-4">
          <section
            className="relative flex h-[953px] flex-col overflow-hidden rounded-[28px] bg-[#131621] px-10 pb-[23px] pt-[37px] text-[#e9eaf2] max-[1250px]:h-[800px] max-[1250px]:p-[30px] max-[640px]:h-[600px] max-[640px]:rounded-[20px] max-[640px]:px-[19px] max-[640px]:pb-[18px] max-[640px]:pt-[23px]"
            aria-label="Repository graph panel"
          >
            <div className="relative z-10 flex items-center justify-between">
              <div>
                <div className="text-sm font-bold tracking-[1.1px] text-[#9a91bb]">
                  01 / REPO
                </div>
                <h2 className="mt-[17px] font-[Manrope,Arial,sans-serif] text-[30px] font-bold tracking-[-.5px] text-[#f4f4fa] max-[1250px]:text-[26px] max-[640px]:mt-2.5 max-[640px]:text-[21px]">
                  Your code, connected.
                </h2>
              </div>
              <span className="flex h-[46px] min-w-[148px] items-center justify-center gap-2.5 rounded-xl border border-[#383b4b] bg-[#242735] text-[17px] text-[#d0d1dd] max-[640px]:h-[37px] max-[640px]:min-w-[82px] max-[640px]:text-[13px]">
                <span className="text-[#8d92a4]">⑂</span> main
              </span>
            </div>
            <div className="relative z-10 mt-4 flex flex-wrap justify-between gap-x-5 gap-y-1 font-mono text-base text-[#858da5] max-[640px]:text-[11px]">
              <span>{analysis?.meta.repo ?? selectedId}</span>
              <span className="flex flex-wrap justify-end gap-x-4">
                {fileCount.toLocaleString()} files ·{" "}
                {analysis?.nodes.filter((node) => node.level === "group")
                  .length ?? 0}{" "}
                groups · {analysis?.findings.length ?? 0} findings ·{" "}
                {analysis?.edges.length.toLocaleString() ?? 0} dependencies
              </span>
            </div>
            {error ? (
              <p role="alert" className="mt-6 text-sm text-[#e9b96a]">
                {error}
              </p>
            ) : analysis ? (
              <RepositoryGraph analysis={analysis} />
            ) : (
              <p role="status" className="mt-6 text-sm text-[#9298ab]">
                Loading repository analysis…
              </p>
            )}
          </section>

          <aside className="grid grid-rows-[333px_1fr] gap-[34px] max-[1250px]:grid-rows-[300px_1fr] max-[1250px]:gap-[22px] max-[1100px]:grid-cols-2 max-[1100px]:grid-rows-none max-[1100px]:gap-4 max-[640px]:grid-cols-1 max-[640px]:gap-[15px]">
            <Card className="gap-0 px-[38px] py-[35px] max-[1250px]:p-7 max-[640px]:min-h-[285px] max-[640px]:rounded-[20px] max-[640px]:p-6">
              <div className="text-sm font-bold tracking-[1.1px] text-[#8790a3] max-[640px]:text-xs">
                02 / LOC
              </div>
              <div className="mt-[27px] flex items-center justify-between gap-3 max-[640px]:mt-[21px]">
                <strong className="font-[Manrope,Arial,sans-serif] text-[64px] font-extrabold leading-none tracking-[-2px] text-[#171a25] max-[1250px]:text-[54px] max-[640px]:text-[49px]">
                  {lineCount.toLocaleString()}
                </strong>
                <span className="rounded-[9px] bg-[#f1edfb] px-[19px] py-2.5 text-[15px] font-semibold text-[#8061da] max-[640px]:px-2.5 max-[640px]:py-2 max-[640px]:text-xs">
                  {analysis?.meta.history.commits.toLocaleString() ?? "—"}{" "}
                  commits
                </span>
              </div>
              <p className="mb-[20px] mt-[15px] text-lg text-[#8991a5] max-[640px]:mb-[18px] max-[640px]:mt-[12px] max-[640px]:text-[15px]">
                Lines of code across {fileCount.toLocaleString()} source files
              </p>
              <div
                className="flex h-[14px] gap-[5px] overflow-hidden rounded-full bg-[#f0eef6]"
                aria-label="Lines of code by language"
              >
                {languageBreakdown.map((language) => (
                  <i
                    key={language.name}
                    className="rounded-full"
                    style={{
                      width: `${language.percentage}%`,
                      backgroundColor: language.color,
                    }}
                    title={`${language.name}: ${language.percentage}%`}
                  />
                ))}
              </div>
              <div className="mt-5 grid grid-cols-3 gap-2 max-[640px]:mt-4">
                {languageBreakdown.map((language) => (
                  <div
                    key={language.name}
                    className="flex min-w-0 flex-col gap-[5px] text-sm text-[#8a91a3] max-[640px]:text-xs"
                  >
                    <span className="flex items-center gap-[9px]">
                      <i
                        className="size-2.5 shrink-0 rounded-[3px]"
                        style={{ backgroundColor: language.color }}
                      />
                      <span className="truncate">{language.name}</span>
                    </span>
                    <b className="ml-[18px] text-base text-[#454b5d]">
                      {language.percentage}%
                    </b>
                  </div>
                ))}
                {!languageBreakdown.length && (
                  <span className="col-span-3 text-sm text-[#8a91a3]">
                    Language data unavailable
                  </span>
                )}
              </div>
            </Card>

            <Card className="flex flex-col px-[38px] pb-7 pt-[35px] max-[1250px]:p-7 max-[640px]:min-h-[380px] max-[640px]:rounded-[20px] max-[640px]:p-6">
              <div className="text-sm font-bold tracking-[1.1px] text-[#8790a3] max-[640px]:text-xs">
                03 / CODE HEALTH
              </div>
              <h2 className="mb-[26px] mt-[17px] font-[Manrope,Arial,sans-serif] text-[25px] font-bold leading-[1.3] tracking-[-.55px] text-[#202330] max-[1250px]:text-[22px] max-[640px]:text-[21px]">
                A little care. A lot more confidence.
              </h2>
              <div className="flex justify-between gap-3 border-b border-[#e9ebf0] py-[18px] text-[#5f6679]">
                <div className="flex flex-col gap-[7px] text-[17px] font-semibold max-[640px]:text-sm">
                  <span>Structure verdict</span>
                  <small className="text-[15px] font-normal text-[#939bad] max-[640px]:text-xs">
                    {structuralFindings.length === 0
                      ? "No structural findings in this analysis."
                      : `${structuralFindings.length} structural finding${structuralFindings.length === 1 ? "" : "s"} identified.`}
                  </small>
                </div>
                <span
                  className={`h-fit min-w-[137px] rounded-[9px] px-[17px] py-2.5 text-center text-sm font-semibold max-[640px]:min-w-[100px] max-[640px]:px-2.5 max-[640px]:text-[11px] ${structuralFindings.length === 0 ? "bg-[#edf1f6] text-[#5f6679]" : "bg-[#fff4e2] text-[#a56d20]"}`}
                >
                  {getVerdict(structuralFindings.length)}
                </span>
              </div>
              <div className="flex justify-between gap-3 py-[18px] pb-1.5 text-[#5f6679]">
                <div className="flex flex-col gap-[7px] text-[17px] font-semibold max-[640px]:text-sm">
                  <span>Change-risk verdict</span>
                  <small className="text-[15px] font-normal text-[#939bad] max-[640px]:text-xs">
                    {changeRiskFindings.length === 0
                      ? "No change-risk findings in this analysis."
                      : `${changeRiskFindings.length} change-risk finding${changeRiskFindings.length === 1 ? "" : "s"} identified.`}
                  </small>
                </div>
                <span
                  className={`h-fit min-w-[137px] rounded-[9px] px-[17px] py-2.5 text-center text-sm font-semibold max-[640px]:min-w-[100px] max-[640px]:px-2.5 max-[640px]:text-[11px] ${changeRiskFindings.length === 0 ? "bg-[#edf1f6] text-[#5f6679]" : "bg-[#fff4e2] text-[#a56d20]"}`}
                >
                  {getVerdict(changeRiskFindings.length)}
                </span>
              </div>
              <div className="mt-2 flex items-end justify-between text-[17px] font-semibold text-[#5f6679] max-[640px]:text-sm">
                <span>Stability</span>
                <strong className="font-[Manrope,Arial,sans-serif] text-[39px] font-extrabold text-[#171a25] max-[640px]:text-[32px]">
                  {stability === null ? "—" : `${stability}%`}
                </strong>
              </div>
              <p className="mt-1 text-xs text-[#939bad]">
                {stability === null
                  ? "Loading repository metrics…"
                  : `${analysis?.findings.length ?? 0} findings across ${fileCount.toLocaleString()} source files.`}
              </p>
              <div className="mb-[30px] mt-[13px] h-[11px] overflow-hidden rounded-full bg-[#efedf6]">
                {stability !== null && (
                  <i
                    className="block h-full rounded-full bg-[#7052e8]"
                    style={{ width: `${stability}%` }}
                  />
                )}
              </div>
              <Button className="flex h-[69px] w-full items-center justify-between rounded-[15px] bg-[#7052e8] px-6 text-xl font-semibold text-white transition-colors hover:bg-[#6245d7] max-[640px]:h-[58px] max-[640px]:text-[17px]">
                Fix top 5 <ArrowRight size={25} />
              </Button>
              <p className="mt-[23px] text-[15px] text-[#969daf] max-[640px]:text-xs">
                The highest-impact improvements, prioritized for you.
              </p>
            </Card>
          </aside>
        </section>

        <footer className="mt-[38px] flex items-center justify-between text-base text-[#9299aa] max-[640px]:mt-[25px] max-[640px]:flex-col max-[640px]:items-start max-[640px]:gap-[15px] max-[640px]:text-[13px]">
          <div className="flex items-center gap-3 max-[640px]:flex-wrap max-[640px]:gap-2">
            <i className="size-3 rounded-full bg-[#518271]" />
            <b className="font-semibold text-[#568071]">Analysis complete</b>
            <span className="ml-[22px] max-[640px]:ml-5 max-[640px]:w-full">
              Last scan 2 minutes ago&nbsp; · &nbsp;main&nbsp; · &nbsp;
              {analysis?.meta.sha.slice(0, 7) ?? "—"}
            </span>
          </div>
          <span>Built for healthier codebases.</span>
        </footer>
      </main>
    </>
  );
}

export default Overview;

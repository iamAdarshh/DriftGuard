import { ArrowRight, ArrowUpRight, ChevronDown } from "lucide-react";
import { Button } from "../../shared/components/shadcn/button";
import { Card } from "../../shared/components/shadcn/card";
import RepositoryGraph from "./RepositoryGraph";
import Navbar from "../../shared/components/Navbar";

function Overview() {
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
            <Button
              variant="outline"
              className="flex h-[63px] min-w-[340px] items-center justify-between gap-4 rounded-xl border-[#d8dce5] bg-white px-[21px] text-lg font-semibold text-[#42485b] hover:border-[#c5bfed] max-[1250px]:min-w-[250px] max-[900px]:h-[54px] max-[900px]:min-w-0 max-[900px]:flex-1 max-[640px]:px-[11px] max-[640px]:text-[13px]"
            >
              acme / platform-web <ChevronDown size={15} />
            </Button>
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
            <div className="relative z-10 mt-4 flex justify-between font-mono text-base text-[#858da5] max-[640px]:text-[11px]">
              <span>acme&nbsp; / &nbsp;platform-web</span>
              <span>48 files · 6 directories</span>
            </div>
            <RepositoryGraph />
          </section>

          <aside className="grid grid-rows-[333px_1fr] gap-[34px] max-[1250px]:grid-rows-[300px_1fr] max-[1250px]:gap-[22px] max-[1100px]:grid-cols-2 max-[1100px]:grid-rows-none max-[1100px]:gap-4 max-[640px]:grid-cols-1 max-[640px]:gap-[15px]">
            <Card className="px-[38px] py-[35px] max-[1250px]:p-7 max-[640px]:min-h-[285px] max-[640px]:rounded-[20px] max-[640px]:p-6">
              <div className="text-sm font-bold tracking-[1.1px] text-[#8790a3] max-[640px]:text-xs">
                02 / LOC
              </div>
              <div className="mt-[27px] flex items-center justify-between gap-3 max-[640px]:mt-[21px]">
                <strong className="font-[Manrope,Arial,sans-serif] text-[64px] font-extrabold leading-none tracking-[-2px] text-[#171a25] max-[1250px]:text-[54px] max-[640px]:text-[49px]">
                  24,816
                </strong>
                <span className="rounded-[9px] bg-[#f1edfb] px-[19px] py-2.5 text-[15px] font-semibold text-[#8061da] max-[640px]:px-2.5 max-[640px]:py-2 max-[640px]:text-xs">
                  +1,248 this week
                </span>
              </div>
              <p className="mb-[29px] mt-[18px] text-lg text-[#8991a5] max-[640px]:mb-[22px] max-[640px]:mt-[15px] max-[640px]:text-[15px]">
                Lines of code across 48 source files
              </p>
              <div className="flex h-[14px] gap-[5px] overflow-hidden rounded-full bg-[#f0eef6]">
                <i className="w-[68%] rounded-full bg-[#7052e8]" />
                <i className="w-[22%] rounded-full bg-[#b8a6ef]" />
                <i className="flex-1 rounded-full bg-[#ddd5f4]" />
              </div>
              <div className="mt-7 grid grid-cols-3 max-[640px]:mt-5">
                <div className="flex flex-col gap-[5px] text-sm text-[#8a91a3] max-[640px]:text-xs">
                  <span className="flex items-center gap-[9px]">
                    <i className="size-2.5 rounded-[3px] bg-[#7052e8]" />
                    TypeScript
                  </span>
                  <b className="ml-[18px] text-base text-[#454b5d]">68%</b>
                </div>
                <div className="flex flex-col items-center gap-[5px] text-sm text-[#8a91a3] max-[640px]:text-xs">
                  <span className="flex items-center gap-[9px]">
                    <i className="size-2.5 rounded-[3px] bg-[#b8a6ef]" />
                    TSX
                  </span>
                  <b className="text-base text-[#454b5d]">22%</b>
                </div>
                <div className="flex flex-col items-end gap-[5px] text-sm text-[#8a91a3] max-[640px]:text-xs">
                  <span className="flex items-center gap-[9px]">
                    <i className="size-2.5 rounded-[3px] bg-[#ddd5f4]" />
                    CSS
                  </span>
                  <b className="mr-[18px] text-base text-[#454b5d]">10%</b>
                </div>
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
                    3 tightly coupled modules
                  </small>
                </div>
                <span className="h-fit min-w-[137px] rounded-[9px] bg-[#fff4e2] px-[17px] py-2.5 text-center text-sm font-semibold text-[#a56d20] max-[640px]:min-w-[100px] max-[640px]:px-2.5 max-[640px]:text-[11px]">
                  Needs attention
                </span>
              </div>
              <div className="flex justify-between gap-3 py-[18px] pb-1.5 text-[#5f6679]">
                <div className="flex flex-col gap-[7px] text-[17px] font-semibold max-[640px]:text-sm">
                  <span>Change-risk verdict</span>
                  <small className="text-[15px] font-normal text-[#939bad] max-[640px]:text-xs">
                    Most risk is concentrated in services/
                  </small>
                </div>
                <span className="h-fit min-w-[137px] rounded-[9px] bg-[#fff4e2] px-[17px] py-2.5 text-center text-sm font-semibold text-[#a56d20] max-[640px]:min-w-[100px] max-[640px]:px-2.5 max-[640px]:text-[11px]">
                  Moderate
                </span>
              </div>
              <div className="mt-2 flex items-end justify-between text-[17px] font-semibold text-[#5f6679] max-[640px]:text-sm">
                <span>Stability</span>
                <strong className="font-[Manrope,Arial,sans-serif] text-[39px] font-extrabold text-[#171a25] max-[640px]:text-[32px]">
                  82%
                </strong>
              </div>
              <div className="mb-[30px] mt-[13px] h-[11px] overflow-hidden rounded-full bg-[#efedf6]">
                <i className="block h-full w-[82%] rounded-full bg-[#7052e8]" />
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
              Last scan 2 minutes ago&nbsp; · &nbsp;main&nbsp; · &nbsp;8f3a2c1
            </span>
          </div>
          <span>Built for healthier codebases.</span>
        </footer>
      </main>
    </>
  );
}

export default Overview;

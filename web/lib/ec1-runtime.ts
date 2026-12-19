import { runEc1Module, type Ec1Host, type Ec1Result } from './ec1-lang';
import { EC1_PROGRAMS, type Ec1Program } from './ec1-programs';

export async function execEc1(name: Ec1Program, host: Ec1Host): Promise<Ec1Result> {
  return runEc1Module(EC1_PROGRAMS[name], host);
}

import { runLearningExperiment } from './learning'
import type { LearningModel } from './learning'
import type { Point } from './data'
self.onmessage=(event:MessageEvent<{history:Record<string,Point[]>;model:LearningModel}>)=>{
  try{self.postMessage({result:runLearningExperiment(event.data.history,event.data.model)})}
  catch(error){self.postMessage({error:error instanceof Error?error.message:String(error)})}
}

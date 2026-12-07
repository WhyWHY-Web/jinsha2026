import { runLearningExperiment } from './learning'
import type { LearningModel,LearningOptions } from './learning'
import type { Point } from './data'
self.onmessage=(event:MessageEvent<{history:Record<string,Point[]>;model:LearningModel;options?:LearningOptions}>)=>{
  try{self.postMessage({result:runLearningExperiment(event.data.history,event.data.model,event.data.options,progress=>self.postMessage({progress}))})}
  catch(error){self.postMessage({error:error instanceof Error?error.message:String(error)})}
}
